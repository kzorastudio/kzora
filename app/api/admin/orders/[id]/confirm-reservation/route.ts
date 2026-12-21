export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeAnyAdmin } from '@/lib/adminGuard'
import { isOwnOrdersOnly } from '@/lib/permissions'
import { takeReservationItems } from '@/lib/reservationStock'
import { supabaseAdminLive as supabaseAdmin } from '@/lib/supabase'

const norm = (s: string | null) => (s || '').trim()

// ─── POST /api/admin/orders/[id]/confirm-reservation ──────────────────────────────
// Turns a ghost/reservation order into a real order («وصلت القطع، جاهز للإرسال»):
//  • takes from inventory every piece not taken yet. A reservation made after
//    supabase/add_reservation_stock.sql already took its pieces when it was created,
//    so usually nothing moves here; an older one takes everything now (as before).
//  • flips is_reservation = false
// Pieces short on stock are still taken: the size goes below zero, which marks the
// shortage to order from the supplier. Only a size/color that does not exist at all
// stops the confirmation (nothing is changed then).
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const auth = await authorizeAnyAdmin(request)
    if ('response' in auth) return auth.response
    const { session } = auth

    const { id } = params

    // ── Fetch order ──────────────────────────────────────────────────────────────
    const { data: order, error: orderErr } = await supabaseAdmin
      .from('orders')
      .select('id, status, created_by_admin_id, is_reservation')
      .eq('id', id)
      .single()

    if (orderErr || !order) return NextResponse.json({ error: 'الطلب غير موجود' }, { status: 404 })
    if (!order.is_reservation) {
      return NextResponse.json({ error: 'هذا الطلب ليس حجزاً مبدئياً' }, { status: 400 })
    }
    if (order.status === 'cancelled') {
      return NextResponse.json({ error: 'الحجز ملغي، أعد تفعيله أولاً ثم ثبّته' }, { status: 400 })
    }
    // Ownership: own-orders-only tiers can confirm only their own reservations.
    if (isOwnOrdersOnly(session.role) && order.created_by_admin_id !== session.id) {
      return NextResponse.json({ error: 'غير مصرح لك بتثبيت هذا الطلب' }, { status: 403 })
    }

    // ── Fetch items ──────────────────────────────────────────────────────────────
    // stock_taken exists once supabase/add_reservation_stock.sql has run.
    let { data: items, error: itemsErr } = await supabaseAdmin
      .from('order_items')
      .select('product_id, product_name, color, size, quantity, stock_taken')
      .eq('order_id', id) as { data: any[] | null; error: any }
    if (itemsErr) {
      ;({ data: items, error: itemsErr } = await supabaseAdmin
        .from('order_items')
        .select('product_id, product_name, color, size, quantity')
        .eq('order_id', id) as { data: any[] | null; error: any })
    }
    if (itemsErr) return NextResponse.json({ error: 'تعذر جلب عناصر الطلب' }, { status: 500 })
    if (!items || items.length === 0) {
      return NextResponse.json({ error: 'الطلب لا يحتوي على منتجات' }, { status: 400 })
    }

    // ── Fetch involved products + variants ───────────────────────────────────────
    const productIds = Array.from(new Set(items.map((i) => i.product_id).filter(Boolean) as string[]))
    const { data: dbProducts, error: prodErr } = await supabaseAdmin
      .from('products')
      .select('id, name, stock_status, variants:product_variants(id, color, size, quantity)')
      .in('id', productIds)
    if (prodErr) return NextResponse.json({ error: 'تعذر التحقق من المنتجات' }, { status: 500 })

    const productMap = new Map((dbProducts || []).map((p: any) => [p.id, p]))

    // ── Every piece not taken yet must have a stock row (no DB writes yet) ──────
    for (const it of items) {
      if (it.stock_taken === true) continue
      const p = productMap.get(it.product_id as string)
      const label = `${it.product_name}${it.color ? ` - ${it.color}` : ''}${it.size ? ` - مقاس ${it.size}` : ''}`
      if (!p) return NextResponse.json({ error: `المنتج "${it.product_name}" لم يعد موجوداً` }, { status: 400 })

      const variantsList: any[] = p.variants || []
      // Products without variants are treated as always-available (no per-size stock).
      if (variantsList.length === 0) continue

      const v = variantsList.find(
        (x: any) => norm(x.color) === norm(it.color) && (x.size || 0) === (it.size || 0)
      )
      if (!v) {
        return NextResponse.json(
          { error: `المقاس/اللون "${label}" غير موجود في المخزون — أضِفه للمخزون أولاً ثم ثبّت الطلب.` },
          { status: 400 }
        )
      }
    }

    // ── Claim the order first, so two clicks never confirm (and take) twice ──────
    const { data: claimed } = await supabaseAdmin
      .from('orders')
      .update({ is_reservation: false, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('is_reservation', true)
      .select('id')
    if (!claimed || claimed.length === 0) {
      return NextResponse.json({ error: 'تم تثبيت هذا الحجز مسبقاً' }, { status: 409 })
    }

    // ── Take what is not taken yet (no availability check: may go below zero) ────
    const taken = await takeReservationItems(id)
    if (!taken.ok) {
      await supabaseAdmin.from('orders').update({ is_reservation: true }).eq('id', id)
      return NextResponse.json({ error: taken.error || 'تعذر تحديث المخزون — حاول مجدداً.' }, { status: 409 })
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('Confirm reservation unexpected error:', err)
    return NextResponse.json({ error: 'حدث خطأ غير متوقع' }, { status: 500 })
  }
}
