export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db } from '@/lib/supabase'
import { isMissingTable, type OrderSnapshot } from '@/lib/shippingBatches'
import { loadChanges } from '@/lib/shippingBatchesServer'

// ─── GET /api/admin/shipping-batches/[id] ─────────────────────────────────────
// One batch: its orders as printed, their status now, and what changed. Read-only.
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const auth = await authorizeApi(request, 'print_orders')
    if ('response' in auth) return auth.response

    const { ready, changed, batches } = await loadChanges({ batchId: params.id })
    if (!ready) return NextResponse.json({ ready: false }, { status: 200 })
    const batch = batches[0]
    if (!batch) return NextResponse.json({ error: 'الدفعة غير موجودة' }, { status: 404 })

    const { data: entries, error } = await db
      .from('shipping_batch_orders')
      .select('id, order_id, order_number, snapshot, reported_at')
      .eq('batch_id', batch.id)
      .order('order_number')
      .limit(2000)
    if (error && !isMissingTable(error)) throw error

    const ids = (entries ?? []).map((e) => e.order_id).filter((x): x is string => !!x)
    const status = new Map<string, string>()
    for (let i = 0; i < ids.length; i += 150) {
      const { data } = await db.from('orders').select('id, status').in('id', ids.slice(i, i + 150))
      for (const o of data ?? []) status.set(o.id, o.status)
    }

    const { data: methods } = await db.from('shipping_methods').select('slug, name').eq('slug', batch.shipping_company)

    return NextResponse.json({
      ready: true,
      batch,
      companyName: methods?.[0]?.name?.trim() || null,
      changed,
      orders: (entries ?? []).map((e) => {
        const snap = e.snapshot as OrderSnapshot
        return {
          entry_id: e.id,
          order_id: e.order_id,
          order_number: e.order_number,
          customer_full_name: snap.customer_full_name,
          governorate: snap.customer_governorate,
          amount_to_collect: snap.amount_to_collect,
          currency_used: snap.currency_used,
          pieces: snap.items.reduce((n, it) => n + it.quantity, 0),
          status_now: e.order_id ? status.get(e.order_id) ?? 'deleted' : 'deleted',
          reported_at: e.reported_at,
        }
      }),
    })
  } catch (err) {
    console.error('Shipping batch GET error:', err)
    return NextResponse.json({ error: 'تعذر تحميل الدفعة' }, { status: 500 })
  }
}
