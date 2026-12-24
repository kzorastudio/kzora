export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db, fetchAllRows } from '@/lib/supabase'
import { can } from '@/lib/permissions'
import { LOCAL_COMPANIES, companyOf, isMissingTable, isReadyOrder } from '@/lib/shippingBatches'
import { loadChanges, getReadyMode, transferReady, CHANGES_WINDOW_DAYS, type BatchRow } from '@/lib/shippingBatchesServer'

// ─── GET /api/admin/shipping-batches ─────────────────────────────────────────
// Everything the «دفعات الشحن» page shows: one card per shipping company with
// ready / unconfirmed / changed-after-sending counts, the unreported changes, and
// the batch history. Read-only.
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'print_orders')
    if ('response' in auth) return auth.response

    // Companies: active shipping methods, then Aleppo delivery and office pickup.
    const { data: methods } = await db
      .from('shipping_methods')
      .select('slug, name, sort_order, is_active')
      .order('sort_order', { ascending: true })
    const names = new Map<string, string>()
    const order: string[] = []
    for (const m of methods ?? []) {
      names.set(m.slug, (m.name || m.slug).trim())
      if (m.is_active) order.push(m.slug)
    }
    for (const c of LOCAL_COMPANIES) { names.set(c.slug, c.name); order.push(c.slug) }

    // Unprinted, not yet shipped orders. A reservation (ghost order) is not
    // shippable until it is confirmed into a real order, so it is left out.
    const { mode, settable } = await getReadyMode()
    const canTransfer = await transferReady()
    const open = await fetchAllRows<{ id: string; transferred_at?: string | null; status: string; shipping_company: string | null; delivery_type: string | null; is_reservation: boolean | null; created_by_admin_id: string | null }>(
      (from, to) => db
        .from('orders')
        .select(`id, status, shipping_company, delivery_type, is_reservation, created_by_admin_id${canTransfer ? ', transferred_at' : ''}`)
        .eq('printed', false)
        .in('status', ['pending', 'confirmed'])
        .order('id')
        .range(from, to) as any
    )

    const counts = new Map<string, { ready: number; transferred: number; unconfirmed: number; changed: number }>()
    const bump = (slug: string) => {
      if (!counts.has(slug)) counts.set(slug, { ready: 0, transferred: 0, unconfirmed: 0, changed: 0 })
      return counts.get(slug)!
    }
    for (const o of open) {
      if (o.is_reservation) continue
      const c = bump(companyOf(o))
      if (o.transferred_at) c.transferred++
      else if (isReadyOrder(o, mode)) c.ready++
      else c.unconfirmed++
    }

    const { ready, changed, batches: recent } = await loadChanges({})
    for (const ch of changed) bump(ch.shipping_company).changed++

    // History: the latest 100 batches (older ones than the changes window show no count).
    let history: (BatchRow & { unreported: number | null })[] = []
    if (ready) {
      const { data, error } = await db
        .from('shipping_batches')
        .select('id, shipping_company, batch_number, order_count, include_unconfirmed, source, printed_by_name, created_at')
        .order('created_at', { ascending: false })
        .limit(100)
      if (error && !isMissingTable(error)) throw error
      const inWindow = new Set(recent.map((b) => b.id))
      const perBatch = new Map<string, number>()
      for (const ch of changed) perBatch.set(ch.batch_id, (perBatch.get(ch.batch_id) ?? 0) + 1)
      history = ((data ?? []) as BatchRow[]).map((b) => ({
        ...b,
        unreported: inWindow.has(b.id) ? perBatch.get(b.id) ?? 0 : null,
      }))
    }

    // Any slug seen in orders but missing from the list still gets a card.
    counts.forEach((_, slug) => { if (!order.includes(slug)) order.push(slug) })
    const companies = order
      .map((slug) => ({ slug, name: names.get(slug) ?? slug, ...(counts.get(slug) ?? { ready: 0, transferred: 0, unconfirmed: 0, changed: 0 }) }))
      // Pickup / unknown / inactive companies only when they have something.
      .filter((c) => (methods ?? []).some((m) => m.slug === c.slug && m.is_active) || c.slug === 'delivery' || c.ready + c.transferred + c.unconfirmed + c.changed > 0)

    return NextResponse.json({
      ready,
      windowDays: CHANGES_WINDOW_DAYS,
      readyMode: mode,
      readyModeSettable: settable,
      canSetReadyMode: can(auth.session.role, 'batch_settings'),
      companies,
      changed,
      history,
    })
  } catch (err) {
    console.error('Shipping batches GET error:', err)
    return NextResponse.json({ error: 'تعذر تحميل دفعات الشحن' }, { status: 500 })
  }
}
