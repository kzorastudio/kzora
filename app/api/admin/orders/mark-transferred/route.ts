export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db } from '@/lib/supabase'
import { TRANSFER_SQL_FILE } from '@/lib/shippingBatches'
import { transferReady } from '@/lib/shippingBatchesServer'

// ─── POST /api/admin/orders/mark-transferred ─────────────────────────────────
// «تم التحويل للشحن»: the orders were sent to the shipping company (at night, from
// home) but their labels are not printed yet. Only sets orders.transferred_at:
// `printed`, the status and stock stay as they are, so the shoe still counts as
// on the shelf in «الجرد» until the print is confirmed the next day.
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'print_orders')
    if ('response' in auth) return auth.response

    const body = await request.json().catch(() => ({}))
    const ids: string[] = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => typeof x === 'string') : []
    if (ids.length === 0) {
      return NextResponse.json({ error: 'لم يتم تحديد أي طلبات' }, { status: 400 })
    }

    if (!(await transferReady())) {
      return NextResponse.json({ error: `يحتاج تشغيل ملف ${TRANSFER_SQL_FILE} مرة واحدة في Supabase` }, { status: 409 })
    }

    const now = new Date().toISOString()
    let updated = 0
    for (let i = 0; i < ids.length; i += 150) {
      const { data, error } = await db
        .from('orders')
        .update({ transferred_at: now })
        .in('id', ids.slice(i, i + 150))
        .eq('printed', false)
        .is('transferred_at', null) // keep the first time it was sent
        .in('status', ['pending', 'confirmed'])
        .select('id')
      if (error) {
        console.error('Mark transferred error:', error)
        return NextResponse.json({ error: 'تعذر حفظ التحويل' }, { status: 500 })
      }
      updated += data?.length ?? 0
    }
    return NextResponse.json({ success: true, updated })
  } catch (err) {
    console.error('Mark transferred unexpected error:', err)
    return NextResponse.json({ error: 'تعذر حفظ التحويل' }, { status: 500 })
  }
}
