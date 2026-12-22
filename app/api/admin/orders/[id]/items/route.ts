export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { reservationTookStock, returnReservationItems, takeReservationItems } from '@/lib/reservationStock'
import { authorizeAnyAdmin } from '@/lib/adminGuard'
import { isOwnOrdersOnly } from '@/lib/permissions'
import { syncStockStatus } from '@/lib/stock'
import { resolveManualPrices } from '@/lib/sales'
// Every read here must be live: Next caches supabase-js GETs even with
// force-dynamic, and a cached order row carries an old updated_at, which made
// the claim below fail with "busy" on every save after the first one (and a
// cached item/variant read would reconcile stock against stale numbers).
import { supabaseAdminLive as supabaseAdmin } from '@/lib/supabase'
import { revalidatePath } from 'next/cache'

const norm = (s: string | null) => (s || '').trim()

// Use the client-provided manual price when it's a real number >= 0, else the
// product's DB price. 0 is a deliberate price (exchange / compensation orders,
// same as the new-order page); a missing or emptied price arrives as null or
// undefined (never coerced with Number()), so it can't turn into a 0 by accident.
const priceOf = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback

// Manual discount override. Unlike prices, 0 is a meaningful value here ("remove
// the discount"), so only a missing/invalid field falls back to the stored one.
const discountOf = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback

// ─── PUT /api/admin/orders/[id]/items ─────────────────────────────────────────────
// Edits the products of a STAFF order with full inventory reconciliation:
//  • returns the old items' quantities back to stock
//  • deducts the new items' quantities from stock
//  • validates availability, updates out_of_stock/in_stock status
//  • recomputes order totals (staff orders = subtotal + shipping, no discounts)
export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const auth = await authorizeAnyAdmin(request)
    if ('response' in auth) return auth.response
    const { session } = auth

    const { id } = params
    const body = await request.json()
    const newItemsRaw: {
      product_id: string; color: string | null; size: number | null; quantity: number
      unit_price_syp?: number; unit_price_usd?: number
    }[] = Array.isArray(body?.items) ? body.items : []
    // Optional: change the order's currency (no exchange rate — just which price column the order uses).
    const currencyUsed: 'SYP' | 'USD' | null =
      body?.currency === 'USD' ? 'USD' : body?.currency === 'SYP' ? 'SYP' : null

    if (newItemsRaw.length === 0) {
      return NextResponse.json({ error: 'يجب أن يحتوي الطلب على منتج واحد على الأقل' }, { status: 400 })
    }

    // ── Fetch order ──────────────────────────────────────────────────────────────
    const { data: order, error: orderErr } = await supabaseAdmin
      .from('orders')
      .select('id, status, currency_used, created_by_admin_id, shipping_fee_syp, shipping_fee_usd, is_reservation, discount_amount_syp, discount_amount_usd, loyalty_discount_syp, loyalty_discount_usd, updated_at')
      .eq('id', id)
      .single()

    if (orderErr || !order) return NextResponse.json({ error: 'الطلب غير موجود' }, { status: 404 })
    // A reservation never goes through the stock moves below. One that took its
    // pieces (supabase/add_reservation_stock.sql) puts the old pieces back and takes
    // the new ones around the items swap; an older one took nothing, so nothing moves.
    const isReservation = order.is_reservation === true
    const reservationTook = isReservation && (await reservationTookStock(id))

    // Editing is allowed for both staff orders and store (customer) orders.
    // Ownership: employees can only edit their own staff orders. Store orders
    // (created_by_admin_id == null) are never owned by an employee, so this also
    // blocks employees from editing customer orders.
    if (isOwnOrdersOnly(session.role) && order.created_by_admin_id !== session.id) {
      return NextResponse.json({ error: 'غير مصرح لك بتعديل هذا الطلب' }, { status: 403 })
    }

    // ── Conflict check: did someone else change the PRODUCTS since this page loaded? ──
    // The page sends the ids of the item rows it was showing. Saving replaces all
    // rows (new ids), so a mismatch means another device edited the products and
    // this save would wipe that edit. Anything else that touches the order —
    // status, printing, payment, delivery fee — bumps updated_at via a DB trigger
    // but is NOT a conflict here. Comparing updated_at used to lock the order for
    // five minutes after any of those, even the user's own previous save.
    const clientItemIds: string[] | null = Array.isArray(body?.client_item_ids)
      ? body.client_item_ids.filter((x: unknown) => typeof x === 'string')
      : null
    if (clientItemIds) {
      const { data: currentRows, error: curErr } = await supabaseAdmin
        .from('order_items')
        .select('id')
        .eq('order_id', id)
      if (curErr) return NextResponse.json({ error: 'تعذر جلب عناصر الطلب' }, { status: 500 })
      const current = new Set((currentRows || []).map((r: { id: string }) => r.id))
      const same = current.size === new Set(clientItemIds).size && clientItemIds.every((x) => current.has(x))
      if (!same) {
        return NextResponse.json(
          { error: 'منتجات هذا الطلب تعدّلت من جهاز آخر. حمّلنا آخر نسخة — راجعها وعدّل من جديد.', code: 'items_changed' },
          { status: 409 }
        )
      }
    }

    // ── Claim the order (compare-and-swap on updated_at) ─────────────────────────
    // Two edits racing on the same order (double-click, two tabs, a retried request)
    // used to each read the same item list, each delete only those stale ids, then
    // each insert its own rows — leaving both sets behind and duplicating the order.
    // Bumping updated_at conditionally lets exactly one request through; the loser
    // bails out here, before any stock or item writes happen.
    const claimStamp = new Date().toISOString()
    let claimQuery = supabaseAdmin
      .from('orders')
      .update({ updated_at: claimStamp })
      .eq('id', id)

    if (order.updated_at) {
      claimQuery = claimQuery.eq('updated_at', order.updated_at)
    } else {
      claimQuery = claimQuery.is('updated_at', null)
    }

    const { data: claimed, error: claimErr } = await claimQuery.select('id')

    if (claimErr) {
      console.error('Order claim error:', claimErr)
      return NextResponse.json({ error: 'تعذر تعديل الطلب' }, { status: 500 })
    }
    if (!claimed || claimed.length === 0) {
      // Another save on this same order landed in the same instant (double tap,
      // two devices). Nothing was written by this request.
      return NextResponse.json(
        { error: 'في حفظ ثاني على نفس الطلب بنفس اللحظة. حمّلنا آخر نسخة — راجعها وجرّب مرة ثانية.', code: 'busy' },
        { status: 409 }
      )
    }

    // ── Fetch current items ──────────────────────────────────────────────────────
    const { data: oldItems, error: oldErr } = await supabaseAdmin
      .from('order_items')
      .select('id, product_id, color, size, quantity')
      .eq('order_id', id)
    if (oldErr) return NextResponse.json({ error: 'تعذر جلب عناصر الطلب' }, { status: 500 })

    // ── Fetch involved products (old + new) ──────────────────────────────────────
    const productIds = Array.from(new Set([
      ...(oldItems || []).map((i) => i.product_id).filter(Boolean) as string[],
      ...newItemsRaw.map((i) => i.product_id),
    ]))

    const { data: dbProducts, error: prodErr } = await supabaseAdmin
      .from('products')
      .select(`
        id, name, price_syp, price_usd, discount_price_syp, discount_price_usd, stock_status,
        variants:product_variants(id, color, size, quantity),
        images:product_images(url, is_main)
      `)
      .in('id', productIds)
    if (prodErr) return NextResponse.json({ error: 'تعذر التحقق من المنتجات' }, { status: 500 })

    const productMap = new Map((dbProducts || []).map((p: any) => [p.id, p]))

    // Maps for stock reconciliation
    const variantQty = new Map<string, number>()      // variantId -> current quantity
    const variantProduct = new Map<string, string>()  // variantId -> product_id
    for (const p of dbProducts || []) {
      for (const v of (p as any).variants || []) {
        variantQty.set(v.id, v.quantity ?? 0)
        variantProduct.set(v.id, p.id)
      }
    }

    // delta[variantId] = (returns from old) - (takes for new). Positive = back to stock.
    const delta = new Map<string, number>()
    const addDelta = (vid: string, d: number) => delta.set(vid, (delta.get(vid) || 0) + d)

    // ── Returns from old items (skipped for reservations — they never deducted) ──
    if (!isReservation) {
      for (const it of oldItems || []) {
        const p = productMap.get(it.product_id)
        if (!p || !p.variants?.length) continue
        const v = p.variants.find((x: any) => norm(x.color) === norm(it.color) && (x.size || 0) === (it.size || 0))
        if (v) addDelta(v.id, it.quantity)
      }
    }

    // ── Validate new items + takes ───────────────────────────────────────────────
    const sanitizedNew: {
      product_id: string; product_name: string; product_image: string | null
      color: string | null; size: number | null; quantity: number
      unit_price_syp: number; unit_price_usd: number
    }[] = []

    const orderCurrency: 'SYP' | 'USD' = (currencyUsed ?? order.currency_used) === 'USD' ? 'USD' : 'SYP'
    for (const it of newItemsRaw) {
      const p = productMap.get(it.product_id)
      const qty = Math.max(1, Number(it.quantity) || 0)
      if (!p) return NextResponse.json({ error: 'أحد المنتجات غير موجود' }, { status: 400 })

      // Reservations may include sizes/colors with no variant yet; they don't deduct stock.
      if (!isReservation && p.variants?.length) {
        const v = p.variants.find((x: any) => norm(x.color) === norm(it.color) && (x.size || 0) === (it.size || 0))
        const label = `${p.name}${it.color ? ` - ${it.color}` : ''}${it.size ? ` - مقاس ${it.size}` : ''}`
        if (!v) return NextResponse.json({ error: `التركيبة غير متوفرة: ${label}` }, { status: 400 })
        addDelta(v.id, -qty)
      }

      const mainImage = (p.images || []).find((im: any) => im.is_main)?.url || (p.images || [])[0]?.url || null
      // An exchange (0 in the order's currency) is saved as 0 in both currencies.
      const dbSyp = p.discount_price_syp ?? p.price_syp
      const dbUsd = p.discount_price_usd ?? p.price_usd
      const unit = resolveManualPrices(
        { syp: priceOf(it.unit_price_syp, dbSyp), usd: priceOf(it.unit_price_usd, dbUsd) },
        { syp: dbSyp, usd: dbUsd },
        orderCurrency
      )
      sanitizedNew.push({
        product_id:     it.product_id,
        product_name:   p.name,
        product_image:  mainImage,
        color:          it.color || null,
        size:           it.size || null,
        quantity:       qty,
        unit_price_syp: unit.syp,
        unit_price_usd: unit.usd,
      })
    }

    // ── Stock validation + updates (skipped entirely for reservations) ───────────
    if (!isReservation) {
      // Validate final stock (no negative)
      for (const [vid, d] of Array.from(delta.entries())) {
        const final = (variantQty.get(vid) ?? 0) + d
        if (final < 0) {
          const pid = variantProduct.get(vid)
          const pName = productMap.get(pid as string)?.name || 'المنتج'
          return NextResponse.json(
            { error: `الكمية المطلوبة من "${pName}" تتجاوز المتاح في المخزون` },
            { status: 400 }
          )
        }
      }

      // Apply variant stock updates
      const affectedProducts = new Set<string>()
      for (const [vid, d] of Array.from(delta.entries())) {
        if (d === 0) continue
        const final = (variantQty.get(vid) ?? 0) + d
        await supabaseAdmin.from('product_variants').update({ quantity: final }).eq('id', vid)
        affectedProducts.add(variantProduct.get(vid) as string)
      }

      // Re-evaluate stock_status for affected products
      await syncStockStatus(affectedProducts)
      if (affectedProducts.size > 0) {
        revalidatePath('/')
        revalidatePath('/products')
      }
    }

    // Reservation that took its pieces: put the old ones back before their rows go.
    if (reservationTook) await returnReservationItems(id)

    // ── Replace order items ──────────────────────────────────────────────────────
    // Delete by order_id, not by the ids read earlier: a stale id list leaves behind
    // any row added in between, which is how the same product piled up on the order.
    const { error: delErr } = await supabaseAdmin.from('order_items').delete().eq('order_id', id)
    if (delErr) {
      console.error('Items edit delete error:', delErr)
      return NextResponse.json({ error: 'تعذر حذف المنتجات القديمة' }, { status: 500 })
    }

    const { error: insErr } = await supabaseAdmin.from('order_items').insert(
      sanitizedNew.map((it) => ({
        order_id:       id,
        product_id:     it.product_id,
        product_name:   it.product_name,
        product_image:  it.product_image,
        color:          it.color,
        size:           it.size,
        quantity:       it.quantity,
        unit_price_syp: it.unit_price_syp,
        unit_price_usd: it.unit_price_usd,
      }))
    )
    if (insErr) {
      console.error('Items edit insert error:', insErr)
      return NextResponse.json({ error: 'تعذر حفظ المنتجات الجديدة' }, { status: 500 })
    }

    // …and take the new pieces (a cancelled reservation keeps nothing taken).
    if (reservationTook && (order as any).status !== 'cancelled') {
      const taken = await takeReservationItems(id)
      if (!taken.ok) console.error('Items edit: reservation take failed', id, taken.error)
    }

    // ── Recompute totals ─────────────────────────────────────────────────────────
    // total = new subtotal − discount + shipping.
    // discount_amount = base discount (coupon / multi-piece / manual) + loyalty discount.
    // The admin edits only the BASE part; the loyalty part is stored separately and is
    // never touched here. When the client sends no discount field, the stored amount is
    // preserved exactly as before, so manual item edits don't wipe an applied discount.
    const subtotalSyp = sanitizedNew.reduce((s, i) => s + i.unit_price_syp * i.quantity, 0)
    const subtotalUsd = sanitizedNew.reduce((s, i) => s + i.unit_price_usd * i.quantity, 0)

    const loyaltySyp = order.loyalty_discount_syp || 0
    const loyaltyUsd = order.loyalty_discount_usd || 0
    const storedBaseSyp = Math.max(0, (order.discount_amount_syp || 0) - loyaltySyp)
    const storedBaseUsd = Math.max(0, (order.discount_amount_usd || 0) - loyaltyUsd)
    // Cap the base discount at the subtotal so a stale/oversized value can't create a
    // negative line in the order summary.
    const baseSyp = Math.min(discountOf(body?.discount_syp, storedBaseSyp), subtotalSyp)
    const baseUsd = Math.min(discountOf(body?.discount_usd, storedBaseUsd), subtotalUsd)

    const discountSyp = baseSyp + loyaltySyp
    const discountUsd = parseFloat((baseUsd + loyaltyUsd).toFixed(2))
    const totalSyp = Math.max(0, subtotalSyp - discountSyp + (order.shipping_fee_syp || 0))
    const totalUsd = Math.max(0, parseFloat((subtotalUsd - discountUsd + (order.shipping_fee_usd || 0)).toFixed(2)))

    await supabaseAdmin
      .from('orders')
      .update({
        subtotal_syp: subtotalSyp,
        subtotal_usd: subtotalUsd,
        discount_amount_syp: discountSyp,
        discount_amount_usd: discountUsd,
        total_syp:    totalSyp,
        total_usd:    totalUsd,
        ...(currencyUsed ? { currency_used: currencyUsed } : {}),
        updated_at:   new Date().toISOString(),
      })
      .eq('id', id)

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('Order items PUT unexpected error:', err)
    return NextResponse.json({ error: 'حدث خطأ غير متوقع' }, { status: 500 })
  }
}
