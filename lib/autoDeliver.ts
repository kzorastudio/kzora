// ─────────────────────────────────────────────────────────────────────────────
// «تم التسليم» تلقائياً: a shipped order becomes delivered AUTO_DELIVER_DAYS after
// it was shipped, without anyone pressing the button.
//
// Only orders first shipped on/after AUTO_DELIVER_FROM are touched — the store
// owner chose "from now on", so the backlog of older shipped orders stays as it
// is. Runs lazily when an admin loads the orders list (no cron needed), at most
// once every RUN_EVERY_MS per server instance.
//
// Side effects mirror a manual change to «تم التسليم» in PUT /api/orders/[id]:
// a status-history row, and the order's loyalty point becomes confirmed.
// shipped → delivered moves no stock, so there is nothing to do for inventory.
// ─────────────────────────────────────────────────────────────────────────────

import { supabaseAdminLive as supabaseAdmin } from '@/lib/supabase'

export const AUTO_DELIVER_DAYS = 20

/** Set to the day this feature goes live: orders shipped before it are left alone. */
export const AUTO_DELIVER_FROM = '2026-12-18T00:00:00+03:00'

const RUN_EVERY_MS = 10 * 60 * 1000
let lastRun = 0

export async function autoDeliverShippedOrders(): Promise<void> {
  const now = Date.now()
  if (now - lastRun < RUN_EVERY_MS) return
  lastRun = now

  try {
    const cutoff = new Date(now - AUTO_DELIVER_DAYS * 24 * 60 * 60 * 1000).toISOString()
    if (cutoff < new Date(AUTO_DELIVER_FROM).toISOString()) return

    // Orders shipped inside [AUTO_DELIVER_FROM, cutoff] that are STILL «تم الشحن»
    // (joined on the order's current status, so delivered/cancelled ones never
    // pile up in this list). Paged, so no server row cap can hide any.
    const candidateSet = new Set<string>()
    for (let from = 0; ; from += 1000) {
      const { data: rows, error } = await supabaseAdmin
        .from('order_status_history')
        .select('order_id, orders!inner(status)')
        .eq('status', 'shipped')
        .eq('orders.status', 'shipped')
        .gte('changed_at', new Date(AUTO_DELIVER_FROM).toISOString())
        .lte('changed_at', cutoff)
        .order('changed_at', { ascending: true })
        .range(from, from + 999)
      if (error) {
        console.error('[AUTO_DELIVER] candidate query failed:', error)
        return
      }
      for (const r of (rows ?? []) as { order_id: string }[]) candidateSet.add(r.order_id)
      if (!rows || rows.length < 1000) break
    }
    const candidates = Array.from(candidateSet)
    if (candidates.length === 0) return

    const due: string[] = []
    for (let i = 0; i < candidates.length; i += 200) {
      const chunk = candidates.slice(i, i + 200)
      // … and were not already shipped before the feature went live (old backlog).
      const { data: older } = await supabaseAdmin
        .from('order_status_history')
        .select('order_id')
        .eq('status', 'shipped')
        .lt('changed_at', new Date(AUTO_DELIVER_FROM).toISOString())
        .in('order_id', chunk)
      const olderIds = new Set((older ?? []).map((r: { order_id: string }) => r.order_id))
      for (const id of chunk) {
        if (!olderIds.has(id)) due.push(id)
      }
    }
    if (due.length === 0) return

    const changedAt = new Date().toISOString()
    const { data: updated, error } = await supabaseAdmin
      .from('orders')
      .update({ status: 'delivered', updated_at: changedAt })
      .in('id', due)
      .eq('status', 'shipped') // never overrides a status someone changed meanwhile
      .select('id')
    if (error) {
      console.error('[AUTO_DELIVER] update failed:', error)
      return
    }
    const ids = (updated ?? []).map((o: { id: string }) => o.id)
    if (ids.length === 0) return

    await supabaseAdmin
      .from('order_status_history')
      .insert(ids.map((order_id) => ({ order_id, status: 'delivered', changed_at: changedAt })))

    await supabaseAdmin
      .from('loyalty_points')
      .update({ status: 'confirmed' })
      .in('order_id', ids)
  } catch (e) {
    // Soft-fail: the orders list must load even if this housekeeping does not.
    console.error('[AUTO_DELIVER] soft fail:', e)
  }
}
