export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db } from '@/lib/supabase'
import { normalizePhone } from '@/lib/utils'
import { isMissingTable, BATCHES_SQL_FILE } from '@/lib/shippingBatches'

const NEEDS_SQL = `يحتاج تشغيل ملف ${BATCHES_SQL_FILE} أولاً`

// ─── POST /api/admin/customer-flags ───────────────────────────────────────────
// «رفض الاستلام». Body: { order_id }. Flags the order's customer phone so their
// next store order must be paid with Sham Cash. The order itself is cancelled by
// the caller through PUT /api/orders/[id] (which restores stock and loyalty).
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'flag_customers')
    if ('response' in auth) return auth.response

    const body = await request.json().catch(() => ({}))
    const orderId = typeof body?.order_id === 'string' ? body.order_id : ''
    if (!orderId) return NextResponse.json({ error: 'الطلب مطلوب' }, { status: 400 })

    const { data: order } = await db
      .from('orders')
      .select('id, order_number, customer_phone')
      .eq('id', orderId)
      .maybeSingle()
    if (!order) return NextResponse.json({ error: 'الطلب غير موجود' }, { status: 404 })

    const phone = normalizePhone(order.customer_phone || '')
    if (!phone) return NextResponse.json({ error: 'لا يوجد رقم هاتف لهذا الطلب' }, { status: 400 })

    const { error } = await db.from('customer_flags').upsert(
      {
        phone,
        reason: 'refused_delivery',
        order_id: order.id,
        order_number: order.order_number,
        created_by_id: auth.session.id || null,
        created_by_name: auth.session.name || null,
        created_at: new Date().toISOString(),
        removed_at: null,
        removed_by_name: null,
      },
      { onConflict: 'phone' }
    )
    if (isMissingTable(error)) return NextResponse.json({ error: NEEDS_SQL }, { status: 409 })
    if (error) throw error

    return NextResponse.json({ success: true, phone })
  } catch (err) {
    console.error('Customer flag POST error:', err)
    return NextResponse.json({ error: 'تعذر وضع العلامة' }, { status: 500 })
  }
}

// ─── DELETE /api/admin/customer-flags?phone=09... ─────────────────────────────
// Removes the flag (store owner). The row stays, marked removed, as a record.
export async function DELETE(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'unflag_customers')
    if ('response' in auth) return auth.response

    const phone = normalizePhone(new URL(request.url).searchParams.get('phone') || '')
    if (!phone) return NextResponse.json({ error: 'رقم الهاتف مطلوب' }, { status: 400 })

    const { error } = await db
      .from('customer_flags')
      .update({ removed_at: new Date().toISOString(), removed_by_name: auth.session.name || null })
      .eq('phone', phone)
      .is('removed_at', null)
    if (isMissingTable(error)) return NextResponse.json({ error: NEEDS_SQL }, { status: 409 })
    if (error) throw error

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('Customer flag DELETE error:', err)
    return NextResponse.json({ error: 'تعذر إزالة العلامة' }, { status: 500 })
  }
}
