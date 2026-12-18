export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeAnyAdmin } from '@/lib/adminGuard'
import { isOwnOrdersOnly } from '@/lib/permissions'
import { syncStockStatus } from '@/lib/stock'
import { supabaseAdminLive as supabaseAdmin } from '@/lib/supabase'
import { revalidatePath } from 'next/cache'

const norm = (s: string | null) => (s || '').trim()

/** Adds `delta` to a variant's quantity with a compare-and-set retry; may go below zero. */
async function adjustVariantQuantity(variantId: string, delta: number): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: cur } = await supabaseAdmin
      .from('product_variants')
      .select('quantity')
      .eq('id', variantId)
      .single()
    if (!cur) return false
    const current = cur.quantity ?? 0
    const { data: updated } = await supabaseAdmin
      .from('product_variants')
      .update({ quantity: current + delta })
      .eq('id', variantId)
      .eq('quantity', current)
      .select('id')
    if (updated && updated.length > 0) return true
  }
  return false
}

// ─── POST /api/admin/orders/[id]/confirm-reservation ──────────────────────────────
// Turns a ghost/reservation order into a real order:
//  • re-checks current availability for every item (stock may have changed)
//  • deducts the items' quantities from inventory (like a normal order)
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
      .select('id, created_by_admin_id, is_reservation')
      .eq('id', id)
      .single()

    if (orderErr || !order) return NextResponse.json({ error: 'الطلب غير موجود' }, { status: 404 })
    if (!order.is_reservation) {
      return NextResponse.json({ error: 'هذا الطلب ليس حجزاً مبدئياً' }, { status: 400 })
    }
    // Ownership: own-orders-only tiers can confirm only their own reservations.
    if (isOwnOrdersOnly(session.role) && order.created_by_admin_id !== session.id) {
      return NextResponse.json({ error: 'غير مصرح لك بتثبيت هذا الطلب' }, { status: 403 })
    }

    // ── Fetch items ──────────────────────────────────────────────────────────────
    const { data: items, error: itemsErr } = await supabaseAdmin
      .from('order_items')
      .select('product_id, product_name, color, size, quantity')
      .eq('order_id', id)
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

    // ── Validate availability + compute deductions (no DB writes yet) ────────────
    const deductions: { variantId: string; quantity: number; productId: string; productName: string }[] = []
    for (const it of items) {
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
      // No availability check: pieces that are not in stock are still taken, and
      // the size goes below zero (e.g. 0 → -1). The negative number is the shortage
      // the store has to order from the supplier (listed on the dashboard).
      deductions.push({
        variantId: v.id,
        quantity: it.quantity,
        productId: it.product_id as string,
        productName: label,
      })
    }

    // ── Apply deductions (all-or-nothing) ──────────────────────────────────────
    // reserve_stock refuses to go below zero, so a reservation uses a
    // compare-and-set loop instead: each write only lands if the quantity is still
    // the one just read, so a customer order placed at the same moment is never
    // overwritten. If any item cannot be written, the ones already taken are put back.
    const affectedProducts = new Set<string>()
    const applied: { variantId: string; quantity: number }[] = []
    for (const d of deductions) {
      const ok = await adjustVariantQuantity(d.variantId, -d.quantity)
      if (!ok) {
        for (const a of applied) await adjustVariantQuantity(a.variantId, a.quantity)
        return NextResponse.json(
          { error: `تعذر تحديث مخزون "${d.productName}" — حاول مجدداً.` },
          { status: 409 }
        )
      }
      applied.push({ variantId: d.variantId, quantity: d.quantity })
      affectedProducts.add(d.productId)
    }

    // ── Re-evaluate stock_status for affected products ───────────────────────────
    await syncStockStatus(affectedProducts)
    if (affectedProducts.size > 0) {
      revalidatePath('/')
      revalidatePath('/products')
    }

    // ── Promote reservation to a normal order ────────────────────────────────────
    await supabaseAdmin
      .from('orders')
      .update({ is_reservation: false, updated_at: new Date().toISOString() })
      .eq('id', id)

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('Confirm reservation unexpected error:', err)
    return NextResponse.json({ error: 'حدث خطأ غير متوقع' }, { status: 500 })
  }
}
