export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { PICKUP_SLUG, isPickupEnabled } from '@/lib/pickup'
import { authorizeApi, authorizeAnyAdmin } from '@/lib/adminGuard'
import { isOwnOrdersOnly } from '@/lib/permissions'
import { supabaseAdminLive as supabaseAdmin } from '@/lib/supabase'
import type { CreateStaffOrderPayload } from '@/types'
import { normalizePhone } from '@/lib/utils'
import { revalidatePath } from 'next/cache'
import { reservationStockReady, takeReservationItems } from '@/lib/reservationStock'
import { generateRandomOrderNumber } from '@/lib/orderNumber'
import { syncStockStatus } from '@/lib/stock'
import { resolveManualPrices } from '@/lib/sales'

// ─── GET /api/admin/staff-orders ────────────────────────────────────────────────
// Returns staff-created orders. Employees see only their own; super_admin sees all
// staff orders, optionally filtered by a specific employee.
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeAnyAdmin(request)
    if ('response' in auth) return auth.response
    const { session } = auth

    const { searchParams } = new URL(request.url)
    const page    = parseInt(searchParams.get('page')  || '1', 10)
    const limit   = Math.min(parseInt(searchParams.get('limit') || '20', 10), 100)
    const status  = searchParams.get('status')
    const search  = searchParams.get('search')
    const printed = searchParams.get('printed')
    const employee = searchParams.get('employee') // only honoured for view_all_orders tiers
    const offset  = (page - 1) * limit

    let query = supabaseAdmin
      .from('orders')
      .select('*, items:order_items(*)', { count: 'exact' })
      .not('created_by_admin_id', 'is', null) // staff orders only
      .order('created_at', { ascending: false })

    if (isOwnOrdersOnly(session.role)) {
      query = query.eq('created_by_admin_id', session.id)
    } else if (employee) {
      query = query.eq('created_by_admin_id', employee)
    }

    if (status)             query = query.eq('status', status)
    if (printed === 'true')  query = query.eq('printed', true)
    if (printed === 'false') query = query.eq('printed', false)
    if (search) {
      query = query.or(
        `order_number.ilike.%${search}%,customer_full_name.ilike.%${search}%,customer_phone.ilike.%${search}%`
      )
    }

    query = query.range(offset, offset + limit - 1)

    const { data: orders, error, count } = await query
    if (error) {
      console.error('Staff orders GET error:', error)
      return NextResponse.json({ error: 'Failed to fetch orders' }, { status: 500 })
    }

    return NextResponse.json({
      orders,
      pagination: {
        total: count ?? 0,
        page,
        limit,
        totalPages: Math.ceil((count ?? 0) / limit),
      },
    })
  } catch (err) {
    console.error('Staff orders GET unexpected error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ─── POST /api/admin/staff-orders ─────────────────────────────────────────────────
// Creates a manual order on behalf of a customer.
// IMPORTANT: skips ALL loyalty, coupons, and multi-item discounts.
// Prices are resolved server-side from the database (no manual pricing).
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'create_staff_orders')
    if ('response' in auth) return auth.response
    const adminId = auth.session.id

    const body: CreateStaffOrderPayload = await request.json()
    const {
      items, customer, delivery_type, shipping_company,
      payment_method, currency_used, notes,
    } = body
    // Ghost/reservation order: no stock validation; out-of-stock sizes are allowed.
    // Once supabase/add_reservation_stock.sql has run, its pieces are taken right away
    // (a size with nothing left goes below zero); before that, only on «تثبيت الحجز».
    const isReservation = body.is_reservation === true
    const reservationTakesStock = isReservation && (await reservationStockReady())

    // When the fee is "determined with the seller" (e.g. 4+ pieces shipping),
    // store 0 and flag it — mirrors the public checkout behaviour.
    const shippingFeeDetermined = body.shipping_fee_determined === true
    const shippingFeeSyp = shippingFeeDetermined ? 0 : Math.max(0, Number(body.shipping_fee_syp) || 0)
    const shippingFeeUsd = shippingFeeDetermined ? 0 : Math.max(0, Number(body.shipping_fee_usd) || 0)

    // ── Basic validation ──────────────────────────────────────────────────────
    if (!items || items.length === 0) {
      return NextResponse.json({ error: 'يجب إضافة منتج واحد على الأقل' }, { status: 400 })
    }
    if (!customer?.full_name || !customer?.phone) {
      return NextResponse.json({ error: 'الاسم ورقم الهاتف مطلوبان' }, { status: 400 })
    }
    if (!customer?.governorate) {
      return NextResponse.json({ error: 'المحافظة مطلوبة' }, { status: 400 })
    }
    if (delivery_type === 'delivery' && !customer?.address?.trim()) {
      return NextResponse.json({ error: 'العنوان مطلوب لخدمة التوصيل' }, { status: 400 })
    }
    if (delivery_type === 'shipping' && !shipping_company) {
      return NextResponse.json({ error: 'يرجى اختيار شركة الشحن' }, { status: 400 })
    }
    // Office pickup can only be ordered while it's switched on in the admin settings
    if (delivery_type === 'delivery' && shipping_company === PICKUP_SLUG) {
      const { data: pickupSettings } = await supabaseAdmin
        .from('homepage_settings')
        .select('*')
        .limit(1)
        .maybeSingle()
      if (!isPickupEnabled(pickupSettings as any)) {
        return NextResponse.json({ error: 'خيار الاستلام من المكتب متوقف حالياً' }, { status: 400 })
      }
    }

    // ── Fetch DB products ───────────────────────────────────────────────────────
    const productIds = items.map((i) => i.product_id).filter((v, i, a) => a.indexOf(v) === i)
    const { data: dbProducts, error: productsError } = await supabaseAdmin
      .from('products')
      .select(`
        id, name, slug, price_syp, price_usd, discount_price_syp, discount_price_usd,
        stock_status, is_published, categories(slug),
        multi_discount_enabled,
        multi_discount_2_items_syp,
        multi_discount_2_items_usd,
        multi_discount_3_plus_syp,
        multi_discount_3_plus_usd,
        colors:product_colors(name_ar, is_available),
        sizes:product_sizes(size, is_available),
        variants:product_variants(id, color, size, quantity),
        images:product_images(url, is_main)
      `)
      .in('id', productIds)

    if (productsError) {
      console.error('Staff products fetch error:', productsError)
      return NextResponse.json({ error: 'تعذر التحقق من المنتجات' }, { status: 500 })
    }

    const productMap = new Map((dbProducts || []).map((p: any) => [p.id, p]))

    // ── Validate items & resolve variants/prices (from DB only) ──────────────────
    const sanitizedItems: {
      product_id: string
      product_name: string
      product_image: string | null
      color: string | null
      size: number | null
      quantity: number
      unit_price_syp: number
      unit_price_usd: number
      variant_id: string | null
      available_quantity: number
    }[] = []

    for (const item of items) {
      const dbProduct = productMap.get(item.product_id)
      const qty = Math.max(1, Number(item.quantity) || 0)

      if (!dbProduct) {
        return NextResponse.json({ error: 'المنتج المطلوب غير موجود' }, { status: 400 })
      }
      // Reservation orders may include out-of-stock products / sizes; availability is
      // re-checked only at confirmation time.
      if (!isReservation && dbProduct.stock_status === 'out_of_stock') {
        return NextResponse.json({ error: `المنتج "${dbProduct.name}" نفد من المخزن` }, { status: 400 })
      }

      const targetColor = (item.color || '').trim()
      const targetSize  = item.size || 0
      let variantId: string | null = null
      let availableQuantity = 0
      const variantsList: any[] = dbProduct.variants || []

      if (variantsList.length > 0) {
        const found = variantsList.find(
          (v: any) => (v.color || '').trim() === targetColor && (v.size || 0) === targetSize
        )
        const colorLabel = item.color ? ` - اللون: ${item.color}` : ''
        const sizeLabel  = item.size  ? ` - المقاس: ${item.size}` : ''
        if (!found) {
          // Reservations allow sizes/colors that have no variant yet (out of inventory).
          if (!isReservation) {
            return NextResponse.json(
              { error: `المنتج "${dbProduct.name}"${colorLabel}${sizeLabel} غير متوفر. اختر تركيبة أخرى.` },
              { status: 400 }
            )
          }
        } else {
          variantId = found.id
          availableQuantity = found.quantity ?? 0
          if (!isReservation && qty > availableQuantity) {
            return NextResponse.json(
              { error: `الكمية المطلوبة من "${dbProduct.name}"${colorLabel}${sizeLabel} غير متوفرة. المتاح: ${availableQuantity}` },
              { status: 400 }
            )
          }
        }
      }

      const mainImage = (dbProduct.images || []).find((im: any) => im.is_main)?.url
        || (dbProduct.images || [])[0]?.url
        || null

      // Default price from DB (discount price if set, otherwise base price)
      const dbPriceSyp = dbProduct.discount_price_syp ?? dbProduct.price_syp
      const dbPriceUsd = dbProduct.discount_price_usd ?? dbProduct.price_usd
      // Allow an admin-supplied manual price (>= 0). Falls back to the DB price only when null/undefined.
      // Must be a real finite number >= 0. Emptied inputs arrive as undefined/null or empty strings
      // which evaluate typeof !== 'number', safely restoring the DB fallback.
      const manualPrice = (v: unknown, fallback: number): number =>
        typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback
      // An exchange (0 in the order's currency) is saved as 0 in both currencies.
      const unit = resolveManualPrices(
        { syp: manualPrice(item.unit_price_syp, dbPriceSyp), usd: manualPrice(item.unit_price_usd, dbPriceUsd) },
        { syp: dbPriceSyp, usd: dbPriceUsd },
        currency_used === 'USD' ? 'USD' : 'SYP'
      )

      sanitizedItems.push({
        product_id:     item.product_id,
        product_name:   dbProduct.name,
        product_image:  mainImage,
        color:          item.color || null,
        size:           item.size || null,
        quantity:       qty,
        unit_price_syp: unit.syp,
        unit_price_usd: unit.usd,
        variant_id:     variantId,
        available_quantity: availableQuantity,
      })
    }

    // ── Multi-item discount (per-product) ────────────────────────────────────
    let multiItemDiscountSyp = 0
    let multiItemDiscountUsd = 0
    {
      // Group quantities by product ID
      const productQuantities: Record<string, number> = {}
      sanitizedItems.forEach(item => {
        productQuantities[item.product_id] = (productQuantities[item.product_id] || 0) + item.quantity
      })

      // For each product, check its own discount settings
      const processedProducts = new Set<string>()
      sanitizedItems.forEach(item => {
        const pid = item.product_id
        if (processedProducts.has(pid)) return
        processedProducts.add(pid)

        const dbProduct = productMap.get(pid)
        if (!dbProduct?.multi_discount_enabled) return

        const qty = productQuantities[pid] || 0
        if (qty === 2) {
          multiItemDiscountSyp += dbProduct.multi_discount_2_items_syp || 0
          multiItemDiscountUsd += dbProduct.multi_discount_2_items_usd || 0
        } else if (qty >= 3) {
          multiItemDiscountSyp += dbProduct.multi_discount_3_plus_syp || 0
          multiItemDiscountUsd += dbProduct.multi_discount_3_plus_usd || 0
        }
      })
    }

    const subtotalSyp = sanitizedItems.reduce((s, i) => s + i.unit_price_syp * i.quantity, 0)
    const subtotalUsd = sanitizedItems.reduce((s, i) => s + i.unit_price_usd * i.quantity, 0)

    // ── Manual discount override ─────────────────────────────────────────────
    // The auto rule above only fires when the SAME product is repeated. The admin
    // can override the amount to grant a multi-piece discount across different
    // products. 0 is meaningful ("no discount"), so only a missing/invalid field
    // falls back to the computed value. Capped at the subtotal.
    const overrideOf = (v: unknown, fallback: number, cap: number): number =>
      typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, cap) : Math.min(fallback, cap)
    const discountSyp = overrideOf(body.discount_syp, multiItemDiscountSyp, subtotalSyp)
    const discountUsd = overrideOf(body.discount_usd, multiItemDiscountUsd, subtotalUsd)

    const totalSyp = Math.max(0, subtotalSyp - discountSyp + shippingFeeSyp)
    const totalUsd = Math.max(0, parseFloat((subtotalUsd - discountUsd + shippingFeeUsd).toFixed(2)))

    // ── Guard: check for negative subtotal ────────────────────────────────────
    const orderCurrency = currency_used === 'USD' ? 'USD' : 'SYP'
    const subtotalInCurrency = orderCurrency === 'USD' ? subtotalUsd : subtotalSyp
    if (subtotalInCurrency < 0) {
      console.error('Staff order rejected: negative subtotal', { orderCurrency, subtotalSyp, subtotalUsd })
      return NextResponse.json(
        { error: `مجموع المنتجات بالسالب بعملة الطلب (${orderCurrency}). تحقق من الأسعار.` },
        { status: 400 }
      )
    }

    // ── Insert order ─────────────────────────────────────────────────────────────
    const orderNumber = await generateRandomOrderNumber()
    const { data: order, error: orderError } = await supabaseAdmin
      .from('orders')
      .insert({
        order_number:            orderNumber,
        customer_full_name:      customer.full_name,
        customer_phone:          normalizePhone(customer.phone),
        customer_governorate:    customer.governorate,
        // Match the store: never null (the column is NOT NULL). Empty string for shipping orders.
        customer_address:        customer.address || '',
        center_name:             customer.center_name || null,
        delivery_type:           delivery_type || 'delivery',
        // Aleppo office pickup = delivery + shipping_company 'pickup' (see lib/pickup.ts)
        shipping_company:        delivery_type === 'delivery'
          ? (shipping_company === PICKUP_SLUG ? PICKUP_SLUG : 'delivery')
          : (shipping_company || ''),
        shipping_fee_syp:        shippingFeeSyp,
        shipping_fee_usd:        shippingFeeUsd,
        shipping_fee_determined: shippingFeeDetermined,
        payment_method:          payment_method || 'cod',
        // NO loyalty discount, but include multi-item discount in discount_amount
        loyalty_discount_syp:    0,
        loyalty_discount_usd:    0,
        coupon_code:             null,
        discount_amount_syp:     discountSyp,
        discount_amount_usd:     discountUsd,
        subtotal_syp:            subtotalSyp,
        subtotal_usd:            subtotalUsd,
        total_syp:               totalSyp,
        total_usd:               totalUsd,
        currency_used:           currency_used || 'SYP',
        status:                  'pending',
        notes:                   notes || null,
        created_by_admin_id:     adminId,
        is_reservation:          isReservation,
        ...(reservationTakesStock ? { reservation_stock_taken: true } : {}),
      })
      .select()
      .single()

    if (orderError || !order) {
      console.error('Staff order insert error:', JSON.stringify(orderError))
      return NextResponse.json(
        { error: orderError?.message ? `تعذر إنشاء الطلب: ${orderError.message}` : 'تعذر إنشاء الطلب' },
        { status: 500 }
      )
    }

    // ── Insert order items ───────────────────────────────────────────────────────
    const { error: itemsError } = await supabaseAdmin
      .from('order_items')
      .insert(
        sanitizedItems.map((item) => ({
          order_id:       order.id,
          product_id:     item.product_id,
          product_name:   item.product_name,
          product_image:  item.product_image,
          color:          item.color,
          size:           item.size,
          quantity:       item.quantity,
          unit_price_syp: item.unit_price_syp,
          unit_price_usd: item.unit_price_usd,
        }))
      )
    if (itemsError) console.error('Staff order items insert error:', itemsError)

    // ── Reservation: take its pieces now (may go below zero) ─────────────────────
    if (reservationTakesStock) {
      const taken = await takeReservationItems(order.id)
      if (!taken.ok) {
        await supabaseAdmin.from('orders').delete().eq('id', order.id)
        return NextResponse.json({ error: taken.error || 'تعذر حجز القطع. حاول مجدداً.' }, { status: 409 })
      }
    }

    // ── Atomic stock reservation (same behaviour as the store) ───────────────────
    // A reservation never goes through here: it either took its pieces just above,
    // or (before the SQL file ran) takes them on «تثبيت الحجز».
    if (!isReservation) {
      const reservePayload = sanitizedItems
        .filter((item) => item.variant_id)
        .map((item) => ({
          variant_id: item.variant_id,
          quantity: item.quantity,
          product_name: item.product_name,
        }))

      if (reservePayload.length > 0) {
        const { error: reserveError } = await supabaseAdmin.rpc('reserve_stock', { p_items: reservePayload })
        if (reserveError) {
          // Roll back the just-created order (cascades to items / history)
          await supabaseAdmin.from('orders').delete().eq('id', order.id)
          const soldOutName = reserveError.message?.split('OUT_OF_STOCK:')[1]?.trim()
          return NextResponse.json(
            {
              error: reserveError.message?.includes('OUT_OF_STOCK')
                ? (soldOutName
                    ? `نفدت الكمية من "${soldOutName}". ربما سبق طلب آخر على القطعة الأخيرة.`
                    : 'نفدت الكمية المطلوبة.')
                : 'تعذر حجز الكمية. يرجى المحاولة مرة أخرى.',
            },
            { status: 409 }
          )
        }

        const productIdsToCheck = new Set<string>()
        sanitizedItems.forEach((item) => {
          if (item.variant_id) productIdsToCheck.add(item.product_id)
        })
        await syncStockStatus(productIdsToCheck)

        for (const pid of Array.from(productIdsToCheck)) {
          // Refresh this product's own page on every sale so availability updates fast.
          const sold = productMap.get(pid) as any
          if (sold?.slug) revalidatePath(`/product/${sold.slug}`)
          const catSlug = sold?.categories?.slug
          if (catSlug) revalidatePath(`/category/${catSlug}`)
        }
        if (productIdsToCheck.size > 0) {
          revalidatePath('/')
          revalidatePath('/products')
        }
      }
    }

    // ── Status history (NO loyalty points inserted) ──────────────────────────────
    await supabaseAdmin.from('order_status_history').insert({
      order_id:   order.id,
      status:     'pending',
      changed_at: new Date().toISOString(),
    })

    return NextResponse.json(
      { orderId: order.id, orderNumber: order.order_number },
      { status: 201 }
    )
  } catch (err) {
    console.error('Staff orders POST unexpected error:', err)
    return NextResponse.json({ error: 'حدث خطأ غير متوقع. يرجى المحاولة مرة أخرى.' }, { status: 500 })
  }
}
