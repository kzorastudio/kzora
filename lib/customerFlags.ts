// A customer phone flagged after refusing a cash-on-delivery parcel («رفض الاستلام»)
// or after any order of theirs became «ملغي مرتجع» (reason 'cancelled_order', set
// automatically by PUT /api/orders/[id]). Their next store order must be prepaid
// with Sham Cash.
// Table: customer_flags (supabase/add_shipping_batches.sql). Every read here
// fails OPEN: if the table is missing or the lookup errors, checkout behaves
// exactly as before — a broken lookup must never block a normal customer.

import { supabaseAdminLive as db } from './supabase'
import { normalizePhone } from './utils'
import { isMissingTable } from './shippingBatches'

export interface CustomerFlag {
  phone: string
  reason: string
  order_id: string | null
  order_number: string | null
  created_by_name: string | null
  created_at: string
}

export const FLAG_REASON_LABELS: Record<string, string> = {
  refused_delivery: 'رفض استلام طلب سابق',
  cancelled_order: 'لديه طلب سابق ملغي مرتجع',
}

export const PREPAY_REQUIRED_MESSAGE = 'لإتمام طلبك يرجى الدفع مسبقاً عبر شام كاش'

/** The active flag on this phone, or null (also null when the table is missing). */
export async function getActiveFlag(rawPhone: string | null | undefined): Promise<CustomerFlag | null> {
  const phone = normalizePhone(rawPhone || '')
  if (!phone) return null
  try {
    const { data, error } = await db
      .from('customer_flags')
      .select('phone, reason, order_id, order_number, created_by_name, created_at')
      .eq('phone', phone)
      .is('removed_at', null)
      .maybeSingle()
    if (error) {
      if (!isMissingTable(error)) console.error('customer_flags lookup error:', error)
      return null
    }
    return (data as CustomerFlag) ?? null
  } catch (e) {
    console.error('customer_flags lookup failed:', e)
    return null
  }
}

export async function isPrepayRequired(rawPhone: string | null | undefined): Promise<boolean> {
  return (await getActiveFlag(rawPhone)) !== null
}

interface Actor { id?: string | null; name?: string | null }

/**
 * An order just became «ملغي مرتجع»: flag its customer's phone. A phone that is
 * already flagged keeps its existing flag (e.g. «رفض الاستلام»). Soft-fails: the
 * cancellation itself has already succeeded and must not be undone by this.
 */
export async function flagCancelledOrder(
  order: { id: string; order_number?: string | null; customer_phone?: string | null },
  actor: Actor
): Promise<void> {
  const phone = normalizePhone(order.customer_phone || '')
  if (!phone) return
  try {
    if (await getActiveFlag(phone)) return
    const { error } = await db.from('customer_flags').upsert(
      {
        phone,
        reason: 'cancelled_order',
        order_id: order.id,
        order_number: order.order_number ?? null,
        created_by_id: actor.id || null,
        created_by_name: actor.name || null,
        created_at: new Date().toISOString(),
        removed_at: null,
        removed_by_name: null,
      },
      { onConflict: 'phone' }
    )
    if (error && !isMissingTable(error)) console.error('flagCancelledOrder error:', error)
  } catch (e) {
    console.error('flagCancelledOrder failed:', e)
  }
}

/**
 * The order was un-cancelled (status set back from «ملغي مرتجع»): drop the
 * automatic flag it created, if that flag is still the active one. A
 * «رفض الاستلام» flag stays — only the store owner removes those.
 */
export async function unflagCancelledOrder(
  order: { id: string; customer_phone?: string | null },
  actor: Actor
): Promise<void> {
  const phone = normalizePhone(order.customer_phone || '')
  if (!phone) return
  try {
    const { error } = await db
      .from('customer_flags')
      .update({ removed_at: new Date().toISOString(), removed_by_name: actor.name || null })
      .eq('phone', phone)
      .eq('order_id', order.id)
      .eq('reason', 'cancelled_order')
      .is('removed_at', null)
    if (error && !isMissingTable(error)) console.error('unflagCancelledOrder error:', error)
  } catch (e) {
    console.error('unflagCancelledOrder failed:', e)
  }
}
