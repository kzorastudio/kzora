export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeAnyAdmin } from '@/lib/adminGuard'
import { isOwnOrdersOnly } from '@/lib/permissions'
import { supabaseAdminLive as supabaseAdmin } from '@/lib/supabase'
import { reservationStockReady, takeReservationItems } from '@/lib/reservationStock'

// ─── POST /api/admin/orders/[id]/take-reservation-stock ──────────────────────────
// «احجز القطع الآن» for a reservation made before supabase/add_reservation_stock.sql
// ran (it took nothing). Takes its pieces now, exactly like a new reservation does
// when it is created, and marks it so cancel / delete / confirm treat it the same.
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const auth = await authorizeAnyAdmin(request)
    if ('response' in auth) return auth.response
    const { session } = auth
    const { id } = params

    if (!(await reservationStockReady())) {
      return NextResponse.json({ error: 'يجب تشغيل ملف SQL الخاص بالحجز أولاً' }, { status: 400 })
    }

    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('*')
      .eq('id', id)
      .maybeSingle()
    if (!order) return NextResponse.json({ error: 'الطلب غير موجود' }, { status: 404 })
    if (isOwnOrdersOnly(session.role) && order.created_by_admin_id !== session.id) {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الطلب' }, { status: 403 })
    }
    if (!order.is_reservation) return NextResponse.json({ error: 'هذا الطلب ليس حجزاً مبدئياً' }, { status: 400 })
    if (order.status === 'cancelled') return NextResponse.json({ error: 'الحجز ملغي' }, { status: 400 })
    if (order.printed) return NextResponse.json({ error: 'الحجز مطبوع، القطع خرجت من الرف' }, { status: 400 })

    // Claim first, so two clicks never take twice.
    const { data: claimed } = await supabaseAdmin
      .from('orders')
      .update({ reservation_stock_taken: true })
      .eq('id', id)
      .eq('is_reservation', true)
      .eq('reservation_stock_taken', false)
      .select('id')
    if (!claimed || claimed.length === 0) {
      return NextResponse.json({ error: 'قطع هذا الحجز محجوزة مسبقاً' }, { status: 409 })
    }

    const taken = await takeReservationItems(id)
    if (!taken.ok) {
      await supabaseAdmin.from('orders').update({ reservation_stock_taken: false }).eq('id', id)
      return NextResponse.json({ error: taken.error || 'تعذر تحديث المخزون' }, { status: 409 })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('Take reservation stock unexpected error:', err)
    return NextResponse.json({ error: 'حدث خطأ غير متوقع' }, { status: 500 })
  }
}
