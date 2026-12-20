export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db } from '@/lib/supabase'
import { diffSnapshots, isMissingTable, BATCHES_SQL_FILE } from '@/lib/shippingBatches'
import { currentBaselines } from '@/lib/shippingBatchesServer'

// ─── POST /api/admin/shipping-batches/report ─────────────────────────────────
// «تم إبلاغ الشركة ✓». Body: { entry_ids: string[], company: string, message?: string }
//
// Each listed order's live state becomes the new baseline, so its changes leave
// the list (a later edit shows up again). What was reported is kept in
// shipping_batch_reports. The orders themselves are not touched.
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'print_orders')
    if ('response' in auth) return auth.response

    const body = await request.json().catch(() => ({}))
    const entryIds: string[] = Array.isArray(body?.entry_ids)
      ? body.entry_ids.filter((x: unknown) => typeof x === 'string').slice(0, 2000)
      : []
    const company = typeof body?.company === 'string' ? body.company.trim() : ''
    const message = typeof body?.message === 'string' ? body.message.slice(0, 20000) : null
    if (entryIds.length === 0 || !company) {
      return NextResponse.json({ error: 'لا توجد تغييرات لإبلاغها' }, { status: 400 })
    }

    let rows
    try {
      rows = await currentBaselines(entryIds)
    } catch (e: any) {
      if (isMissingTable(e)) {
        return NextResponse.json({ error: `يحتاج تشغيل ملف ${BATCHES_SQL_FILE} أولاً` }, { status: 409 })
      }
      throw e
    }

    const now = new Date().toISOString()
    const log = rows.map(({ entry, baseline }) => ({
      entry_id: entry.id,
      order_id: entry.order_id,
      order_number: entry.order_number,
      changes: diffSnapshots(entry.reported_snapshot ?? entry.snapshot, baseline.deleted ? null : baseline),
    }))

    // Log first: if it fails nothing is hidden, so nothing is lost.
    const { error: logErr } = await db.from('shipping_batch_reports').insert({
      shipping_company: company,
      changes: log,
      message,
      reported_by_id: auth.session.id || null,
      reported_by_name: auth.session.name || null,
    })
    if (logErr) throw logErr

    for (const { entry, baseline } of rows) {
      const { error } = await db
        .from('shipping_batch_orders')
        .update({ reported_snapshot: baseline, reported_at: now })
        .eq('id', entry.id)
      if (error) throw error
    }

    return NextResponse.json({ success: true, reported: rows.length })
  } catch (err) {
    console.error('Shipping batches report error:', err)
    return NextResponse.json({ error: 'تعذر حفظ الإبلاغ' }, { status: 500 })
  }
}
