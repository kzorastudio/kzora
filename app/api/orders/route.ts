export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { isUsdShownLive } from '@/lib/currencySettings'
import { authorizeAnyAdmin } from '@/lib/adminGuard'
import { isOwnOrdersOnly } from '@/lib/permissions'
import { autoDeliverShippedOrders } from '@/lib/autoDeliver'
import { shamCashDiscountSyp, configuredShamCashDiscountSyp, toUsdAtOrderRatio, orderConsentText, consentAppliesTo } from '@/lib/orderExtras'
import { supabaseAdminLive as supabaseAdmin, areCouponsEnabled } from '@/lib/supabase'
import type { CreateOrderPayload } from '@/types'
import { revalidatePath } from 'next/cache'
import { normalizePhone } from '@/lib/utils'
import { isPrepayRequired, PREPAY_REQUIRED_MESSAGE } from '@/lib/customerFlags'
import { sendPurchaseEvent } from '@/lib/metaCapi'
import { isArabicTripleName } from '@/lib/validators'
import { generateRandomOrderNumber } from '@/lib/orderNumber'
import { syncStockStatus } from '@/lib/stock'
import { PICKUP_SLUG, isPickupEnabled } from '@/lib/pickup'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// ─── GET /api/orders ───────────────────────────────────────────────────────────
// Admin only. Returns paginated orders list.
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeAnyAdmin(request)
    if ('response' in auth) return auth.response
    const { session } = auth

    // Housekeeping: shipped orders past AUTO_DELIVER_DAYS become «تم التسليم».
    if (!isOwnOrdersOnly(session.role)) await autoDeliverShippedOrders()

    const { searchParams } = new URL(request.url)
    const page   = parseInt(searchParams.get('page')   || '1',  10)
    const limit  = Math.min(parseInt(searchParams.get('limit') || '20', 10), 100)
    const status = searchParams.get('status')
    const search = searchParams.get('search')
    const printed = searchParams.get('printed')        // 'true' | 'false'
    const source  = searchParams.get('source')         // comma list of 'store' | 'staff' | admin_id
    const company = searchParams.get('company')        // shipping_company slug (e.g. 'karam') or 'delivery'
    const from    = searchParams.get('from')           // YYYY-MM-DD, Syria time, inclusive
    const to      = searchParams.get('to')             // YYYY-MM-DD, Syria time, inclusive
    const offset = (page - 1) * limit

    let query = supabaseAdmin
      .from('orders')
      .select('*, items:order_items(*), creator:created_by_admin_id(id, name, role)', { count: 'exact' })
      .order('created_at', { ascending: false })

    // ─── Role-based isolation (enforced server-side, never trust the client) ───
    if (isOwnOrdersOnly(session.role)) {
      // These tiers can only ever see the orders they created themselves.
      query = query.eq('created_by_admin_id', session.id)
    } else {
      // Tiers with view_all_orders may optionally filter by one or more sources;
      // an order matches if it fits any of them.
      const parts = (source ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      const ids = parts.filter((p) => UUID_RE.test(p))
      const conditions: string[] = []
      if (parts.includes('store')) conditions.push('created_by_admin_id.is.null')
      if (parts.includes('staff')) conditions.push('created_by_admin_id.not.is.null')
      if (ids.length > 0) conditions.push(`created_by_admin_id.in.(${ids.join(',')})`)
      if (conditions.length > 0) query = query.or(conditions.join(','))
    }

    // Date range in Syria time (UTC+3 all year)
    if (from && DATE_RE.test(from)) query = query.gte('created_at', `${from}T00:00:00+03:00`)
    if (to && DATE_RE.test(to))     query = query.lte('created_at', `${to}T23:59:59.999+03:00`)

    if (printed === 'true')  query = query.eq('printed', true)
    if (printed === 'false') query = query.eq('printed', false)

    if (status) query = query.eq('status', status)
    // Filter by shipping company (slug), or 'delivery' for local delivery orders.
    if (company) query = query.eq('shipping_company', company)
    if (search) {
      query = query.or(
        `order_number.ilike.%${search}%,customer_full_name.ilike.%${search}%,customer_phone.ilike.%${search}%`
      )
    }

    query = query.range(offset, offset + limit - 1)

    const { data: orders, error, count } = await query

    if (error) {
      console.error('Orders GET error:', error)
      return NextResponse.json({ error: 'Failed to fetch orders' }, { status: 500 })
    }

    return NextResponse.json({
      orders,
      pagination: {
        total:      count ?? 0,
        page,
        limit,
        totalPages: Math.ceil((count ?? 0) / limit),
      },
    })
  } catch (err) {
    console.error('Orders GET unexpected error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ─── POST /api/orders ──────────────────────────────────────────────────────────
// Public. Creates a new order with full validation.
export async function POST(request: NextRequest) {
  try {
    const body: CreateOrderPayload = await request.json()
    const {
      items, customer, delivery_type, shipping_company,
      payment_method, payment_transaction_id,
      coupon_code, currency_used, notes,
    } = body

    let shipping_fee_determined = body.shipping_fee_determined || false
    // Aleppo pickup from the delivery office: sent as delivery + shipping_company 'pickup'
    const isPickup = delivery_type === 'delivery' && shipping_company === PICKUP_SLUG

    // ── Basic validation ───────────────────────────────────────────────────────
    if (!items || items.length === 0) {
      return NextResponse.json({ error: 'السلة فارغة' }, { status: 400 })
    }
    if (!customer?.full_name || !customer?.phone) {
      return NextResponse.json({ error: 'الاسم ورقم الهاتف مطلوبان' }, { status: 400 })
    }
    if (!isArabicTripleName(customer.full_name)) {
      return NextResponse.json({ error: '\u064a\u0631\u062c\u0649 \u0643\u062a\u0627\u0628\u0629 \u0627\u0644\u0627\u0633\u0645 \u0627\u0644\u062b\u0644\u0627\u062b\u064a \u0628\u0627\u0644\u0623\u062d\u0631\u0641 \u0627\u0644\u0639\u0631\u0628\u064a\u0629 \u0641\u0642\u0637' }, { status: 400 })
    }
    if (!customer?.governorate) {
      return NextResponse.json({ error: 'المحافظة مطلوبة' }, { status: 400 })
    }
    // address is required for delivery (Aleppo); for shipping it's the center name
    if (delivery_type === 'delivery' && !customer?.address?.trim()) {
      return NextResponse.json({ error: 'العنوان مطلوب لخدمة التوصيل' }, { status: 400 })
    }
    if (delivery_type === 'shipping' && !shipping_company) {
      return NextResponse.json({ error: 'يرجى اختيار شركة الشحن' }, { status: 400 })
    }

    // «رفض الاستلام»: a phone flagged after refusing a parcel must prepay with
    // Sham Cash. Enforced here, not just hidden in the form. Fails open when the
    // flag table does not exist yet (see lib/customerFlags.ts).
    if (payment_method !== 'sham_cash' && (await isPrepayRequired(customer.phone))) {
      return NextResponse.json({ error: PREPAY_REQUIRED_MESSAGE, code: 'PREPAY_REQUIRED' }, { status: 400 })
    }

    // ── Step 1: Fetch DB products ──────────────────────────────────────────────
    const productIds = items.map((i) => i.product_id).filter((v, i, a) => a.indexOf(v) === i)

    const { data: dbProducts, error: productsError } = await supabaseAdmin
      .from('products')
      .select(`
        id, name, slug, price_syp, price_usd, discount_price_syp, discount_price_usd,
        stock_status, is_published, categories(slug),
        multi_discount_enabled, multi_discount_2_items_syp, multi_discount_2_items_usd,
        multi_discount_3_plus_syp, multi_discount_3_plus_usd,
        colors:product_colors(name_ar, is_available),
        sizes:product_sizes(size, is_available),
        variants:product_variants(id, color, size, quantity)
      `)
      .in('id', productIds)

    if (productsError) {
      console.error('Products fetch error:', productsError)
      return NextResponse.json({ error: 'تعذر التحقق من المنتجات' }, { status: 500 })
    }

    const productMap = new Map(
      (dbProducts || []).map((p: any) => [p.id, p])
    )

    // ── Step 2: Validate items & resolve variants ──────────────────────────────
    const sanitizedItems: (typeof items[0] & {
      variant_id: string | null
      available_quantity: number
      has_variant_tracking: boolean
    })[] = []

    for (const item of items) {
      const dbProduct = productMap.get(item.product_id)

      if (!dbProduct) {
        return NextResponse.json(
          { error: `المنتج المطلوب غير موجود في قاعدة البيانات` },
          { status: 400 }
        )
      }

      if (!dbProduct.is_published) {
        return NextResponse.json(
          { error: `المنتج "${dbProduct.name}" غير منشور حالياً، يرجى التواصل معنا عبر الواتساب` },
          { status: 400 }
        )
      }

      if (dbProduct.stock_status === 'out_of_stock') {
        return NextResponse.json(
          { error: `المنتج "${dbProduct.name}" نفد من المخزن حالياً` },
          { status: 400 }
        )
      }

      // Check color availability
      if (item.color) {
        const color = dbProduct.colors?.find((c: any) => c.name_ar === item.color)
        if (color && !color.is_available) {
          return NextResponse.json(
            { error: `اللون "${item.color}" للمنتج "${dbProduct.name}" غير متوفر حالياً` },
            { status: 400 }
          )
        }
      }

      // Check size availability
      if (item.size) {
        const sizeObj = dbProduct.sizes?.find((s: any) => s.size === item.size)
        if (sizeObj && !sizeObj.is_available) {
          return NextResponse.json(
            { error: `المقاس "${item.size}" للمنتج "${dbProduct.name}" غير متوفر حالياً` },
            { status: 400 }
          )
        }
      }

      // ── Variant lookup ──────────────────────────────────────────────────────
      const targetColor = item.color || ''
      const targetSize  = item.size  || 0

      let variantId: string | null = null
      let availableQuantity = 0
      let has_variant_tracking = false

      const variantsList: any[] = dbProduct.variants || []

      if (variantsList.length > 0) {
        has_variant_tracking = true
        // Trim whitespace defensively so a stray space in the color name doesn't break the match
        const norm = (s: string) => s.trim()
        const found = variantsList.find(
          (v: any) => norm(v.color || '') === norm(targetColor) && (v.size || 0) === targetSize
        )

        const colorLabel = item.color ? ` - اللون: ${item.color}` : ''
        const sizeLabel  = item.size  ? ` - المقاس: ${item.size}` : ''

        // CRITICAL: when variant tracking is enabled, a missing combo means we don't carry it.
        // Without this rejection, customers could order combinations the admin never stocked.
        if (!found) {
          return NextResponse.json(
            {
              error: `المنتج "${dbProduct.name}"${colorLabel}${sizeLabel} غير متوفر حالياً. يرجى اختيار تركيبة أخرى.`,
            },
            { status: 400 }
          )
        }

        variantId = found.id
        availableQuantity = found.quantity ?? 0

        if (availableQuantity <= 0) {
          return NextResponse.json(
            {
              error: `المنتج "${dbProduct.name}"${colorLabel}${sizeLabel} نفد من المخزن.`,
            },
            { status: 400 }
          )
        }

        if (item.quantity > availableQuantity) {
          return NextResponse.json(
            {
              error: `الكمية المطلوبة من "${dbProduct.name}"${colorLabel}${sizeLabel} غير متوفرة. الكمية المتاحة: ${availableQuantity} فقط`,
            },
            { status: 400 }
          )
        }
      }
      // no variants at all → rely on stock_status (checked above)

      sanitizedItems.push({
        ...item,
        product_name:   dbProduct.name,
        unit_price_syp: dbProduct.discount_price_syp ?? dbProduct.price_syp,
        unit_price_usd: dbProduct.discount_price_usd ?? dbProduct.price_usd,
        variant_id:     variantId,
        available_quantity: availableQuantity,
        has_variant_tracking,
      })
    }

    // ── Step 3: Subtotals ──────────────────────────────────────────────────────
    const subtotalSyp = sanitizedItems.reduce(
      (sum, i) => sum + i.unit_price_syp * i.quantity, 0
    )
    const subtotalUsd = sanitizedItems.reduce(
      (sum, i) => sum + i.unit_price_usd * i.quantity, 0
    )

    // ── Step 4: Fetch homepage settings ───────────────────────────────────────
    const totalItemsCount = sanitizedItems.reduce((acc, i) => acc + i.quantity, 0)

    // select('*') so the optional pickup columns are read when they exist and
    // simply absent before supabase/add_pickup_option.sql has run.
    const { data: settingsRaw } = await supabaseAdmin
      .from('homepage_settings')
      .select('*')
      .limit(1)
      .maybeSingle()
    const settings = settingsRaw as any

    if (isPickup && !isPickupEnabled(settings)) {
      return NextResponse.json({ error: 'الاستلام من المكتب غير متاح حالياً، يرجى اختيار طريقة أخرى' }, { status: 400 })
    }

    // Mandatory pre-order acknowledgement (store owner can switch it off / reword it).
    // The text saved on the order is the server's current text, never the client's.
    const consentText = consentAppliesTo(delivery_type) ? orderConsentText(settings) : null
    if (consentText && body.consent_accepted !== true) {
      return NextResponse.json({ error: 'يرجى الموافقة على شروط الاستلام قبل إتمام الطلب' }, { status: 400 })
    }


    // ── Step 6: Coupon validation (NOT increment yet) ─────────────────────────
    let discountSyp = 0
    let discountUsd = 0
    let appliedCouponCode: string | null = null
    let couponId: string | null = null
    let couponUsedCount = 0

    // Owner switched discount codes off: ignore any code rather than rejecting the order
    if (coupon_code && (await areCouponsEnabled())) {
      const { data: coupon, error: couponError } = await supabaseAdmin
        .from('coupons')
        .select('*')
        .eq('code', coupon_code.toUpperCase().trim())
        .eq('is_active', true)
        .single()

      if (couponError || !coupon) {
        return NextResponse.json({ error: 'الكوبون غير صالح' }, { status: 400 })
      }
      if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) {
        return NextResponse.json({ error: 'انتهت صلاحية الكوبون' }, { status: 400 })
      }
      if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses) {
        return NextResponse.json({ error: 'تم استنفاد استخدامات الكوبون' }, { status: 400 })
      }
      if (subtotalSyp < (coupon.min_order_syp ?? 0)) {
        return NextResponse.json(
          { error: `الحد الأدنى للطلب هو ${(coupon.min_order_syp ?? 0).toLocaleString()} ل.س` },
          { status: 400 }
        )
      }

      if (coupon.type === 'percentage') {
        discountSyp = Math.round((subtotalSyp * coupon.value) / 100)
        discountUsd = parseFloat(((subtotalUsd * coupon.value) / 100).toFixed(2))
      } else {
        discountSyp = Math.min(coupon.value, subtotalSyp)
        const ratio = subtotalSyp > 0 ? subtotalUsd / subtotalSyp : 0
        discountUsd = parseFloat((discountSyp * ratio).toFixed(2))
      }

      appliedCouponCode = coupon.code
      couponId = coupon.id
      couponUsedCount = coupon.used_count
    }

    // ── Step 7: Shipping fee ───────────────────────────────────────────────────
    let shipping_fee_syp = 0
    let shipping_fee_usd = 0

    if (shipping_fee_determined) {
      // Fee will be negotiated via WhatsApp — store as 0
      shipping_fee_syp = 0
      shipping_fee_usd = 0
    } else if (isPickup) {
      shipping_fee_syp = settings?.pickup_fee_syp ?? 0
      shipping_fee_usd = settings?.pickup_fee_usd ?? 0
    } else if (delivery_type === 'delivery') {
      shipping_fee_syp = settings?.delivery_fee_syp ?? 0
      shipping_fee_usd = settings?.delivery_fee_usd ?? 0
    } else if (delivery_type === 'shipping' && shipping_company) {
      // RULE: 4+ items go to WhatsApp
      if (totalItemsCount >= 4) {
        shipping_fee_syp = 0
        shipping_fee_usd = 0
        shipping_fee_determined = true
      } else {
        // Strict piece-count-based from settings
        if (totalItemsCount === 1) {
          shipping_fee_syp = settings?.shipping_fee_1_piece_syp ?? 0
          shipping_fee_usd = settings?.shipping_fee_1_piece_usd ?? 0
        } else if (totalItemsCount === 2) {
          shipping_fee_syp = settings?.shipping_fee_2_pieces_syp ?? 0
          shipping_fee_usd = settings?.shipping_fee_2_pieces_usd ?? 0
        } else {
          // Exactly 3 pieces
          shipping_fee_syp = settings?.shipping_fee_3_plus_pieces_syp ?? 0
          shipping_fee_usd = settings?.shipping_fee_3_plus_pieces_usd ?? 0
          // If no fee set for 3 pieces, mark as determined
          if (shipping_fee_syp === 0) shipping_fee_determined = true
        }
      }
    }

    // ── Step 8: Loyalty discount ───────────────────────────────────────────────
    let loyaltyDiscountSyp = 0
    let loyaltyDiscountUsd = 0
    let loyaltyPointsToUpdate: string[] = []

    const normalizedPhone = normalizePhone(customer.phone)

    const { data: loyaltyPoints } = await supabaseAdmin
      .from('loyalty_points')
      .select('id')
      .eq('customer_phone', normalizedPhone)
      .eq('status', 'confirmed')
      .eq('cycle_used', false)
      .order('created_at', { ascending: true })

    if (loyaltyPoints && loyaltyPoints.length >= 3) {
      loyaltyDiscountSyp = 1000
      const orderRatio = subtotalSyp > 0 ? subtotalUsd / subtotalSyp : 0
      loyaltyDiscountUsd = parseFloat((1000 * orderRatio).toFixed(2))
      loyaltyPointsToUpdate = loyaltyPoints.slice(0, 3).map((p: any) => p.id)
    }

    // ── Step 9: Final totals ───────────────────────────────────────────────────
    // ── Multi-item discount (per-product) ────────────────────────────────────
    let multiItemDiscountSyp = 0
    let multiItemDiscountUsd = 0
    {
      // Group quantities by product ID
      const productQuantities: Record<string, number> = {}
      sanitizedItems.forEach(item => {
        productQuantities[item.product_id as string] = (productQuantities[item.product_id as string] || 0) + item.quantity
      })

      // For each product, check its own discount settings
      const processedProducts = new Set<string>()
      sanitizedItems.forEach(item => {
        const pid = item.product_id as string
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

      if (multiItemDiscountSyp > 0 && multiItemDiscountUsd === 0) {
        const orderRatio = subtotalSyp > 0 ? subtotalUsd / subtotalSyp : 0
        multiItemDiscountUsd = parseFloat((multiItemDiscountSyp * orderRatio).toFixed(2))
      }
    }

    // ── Sham Cash prepayment discount (amount set by the store owner) ────────
    const shamCashDiscSyp = shamCashDiscountSyp(settings, payment_method, {
      coupon:  discountSyp > 0,
      loyalty: loyaltyDiscountSyp > 0,
      multi:   multiItemDiscountSyp > 0,
      refused: payment_method === 'sham_cash' && configuredShamCashDiscountSyp(settings) > 0 && settings?.sham_cash_for_refused === false
        ? await isPrepayRequired(customer.phone)
        : false,
    })
    const shamCashDiscUsd = toUsdAtOrderRatio(shamCashDiscSyp, subtotalSyp, subtotalUsd)

    const finalDiscountSyp = discountSyp + loyaltyDiscountSyp + multiItemDiscountSyp + shamCashDiscSyp
    const finalDiscountUsd = parseFloat(
      (discountUsd + loyaltyDiscountUsd + multiItemDiscountUsd + shamCashDiscUsd).toFixed(2)
    )
    const totalSyp = Math.max(0, subtotalSyp - finalDiscountSyp + shipping_fee_syp)
    const totalUsd = Math.max(0, parseFloat((subtotalUsd - finalDiscountUsd + shipping_fee_usd).toFixed(2)))

    // ── Step 10: Generate random order number ─────────────────────────────────
    const orderNumber = await generateRandomOrderNumber()

    // ── Step 11: Insert order ─────────────────────────────────────────────────
    const { data: order, error: orderError } = await supabaseAdmin
      .from('orders')
      .insert({
        order_number:            orderNumber,
        customer_full_name:      customer.full_name,
        customer_phone:          normalizePhone(customer.phone),
        customer_governorate:    customer.governorate,
        customer_address:        customer.address || null,
        center_name:             customer.center_name || null,
        delivery_type:           delivery_type || 'delivery',
        shipping_company:        isPickup ? PICKUP_SLUG : delivery_type === 'delivery' ? 'delivery' : (shipping_company || ''),
        shipping_fee_syp,
        shipping_fee_usd,
        payment_method:          payment_method || 'cod',
        payment_transaction_id:  payment_transaction_id || null,
        shipping_fee_determined: shipping_fee_determined ?? false,
        loyalty_discount_syp:    loyaltyDiscountSyp,
        loyalty_discount_usd:    loyaltyDiscountUsd,
        coupon_code:             appliedCouponCode,
        discount_amount_syp:     finalDiscountSyp,
        discount_amount_usd:     finalDiscountUsd,
        subtotal_syp:            subtotalSyp,
        subtotal_usd:            subtotalUsd,
        total_syp:               totalSyp,
        total_usd:               totalUsd,
        // Lira-only while the store owner hides the dollar (whatever the browser sent).
        currency_used:           currency_used === 'USD' && (await isUsdShownLive()) ? 'USD' : 'SYP',
        status:                  'pending',
        notes:                   notes || null,
        // Optional columns: only written when in use, so orders keep working
        // before supabase/add_sham_cash_discount_and_consent.sql has run.
        ...(shamCashDiscSyp > 0 ? {
          sham_cash_discount_syp: shamCashDiscSyp,
          sham_cash_discount_usd: shamCashDiscUsd,
        } : {}),
        ...(consentText ? {
          consent_text:        consentText,
          consent_accepted_at: new Date().toISOString(),
        } : {}),
      })
      .select()
      .single()

    if (orderError || !order) {
      console.error('Order insert error:', JSON.stringify(orderError))
      return NextResponse.json(
        {
          error: orderError?.message
            ? `تعذر إنشاء الطلب: ${orderError.message}`
            : 'تعذر إنشاء الطلب. يرجى المحاولة مرة أخرى.',
        },
        { status: 500 }
      )
    }

    // ── Step 12: Insert order items ───────────────────────────────────────────
    const { error: itemsError } = await supabaseAdmin
      .from('order_items')
      .insert(
        sanitizedItems.map((item) => ({
          order_id:      order.id,
          product_id:    item.product_id,
          product_name:  item.product_name,
          product_image: item.product_image || null,
          color:         item.color  || null,
          size:          item.size   || null,
          quantity:      item.quantity,
          unit_price_syp: item.unit_price_syp,
          unit_price_usd: item.unit_price_usd,
        }))
      )

    if (itemsError) {
      console.error('Order items insert error:', itemsError)
      // Order was created; items failure is logged but we don't abort
    }

    // ── Step 13: Atomic stock reservation (prevents overselling) ──────────────
    // Decrement every variant in ONE all-or-nothing DB transaction. If another
    // order grabbed the last piece a moment earlier, this rejects atomically and
    // we roll back the order we just created so no phantom order survives.
    const productIdsToCheck = new Set<string>()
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
        // Roll back the just-created order (cascades to items / history / loyalty)
        await supabaseAdmin.from('orders').delete().eq('id', order.id)
        const soldOutName = reserveError.message?.split('OUT_OF_STOCK:')[1]?.trim()
        return NextResponse.json(
          {
            error: reserveError.message?.includes('OUT_OF_STOCK')
              ? (soldOutName
                  ? `نفدت الكمية من "${soldOutName}". ربما سبقك طلب آخر على القطعة الأخيرة.`
                  : 'نفدت الكمية المطلوبة. ربما سبقك طلب آخر.')
              : 'تعذر حجز الكمية. يرجى المحاولة مرة أخرى.',
          },
          { status: 409 }
        )
      }
      sanitizedItems.forEach((item) => {
        if (item.variant_id) productIdsToCheck.add(item.product_id)
      })
    }

    // Re-evaluate in_stock / low_stock / out_of_stock from the live quantities.
    await syncStockStatus(productIdsToCheck)

    for (const pid of Array.from(productIdsToCheck)) {

      // Refresh this product's own cached page on EVERY sale (not just sell-out),
      // so the size availability customers see updates immediately instead of
      // waiting up to 5 minutes for ISR. The product/category data was fetched above.
      const sold = productMap.get(pid) as any
      if (sold?.slug) revalidatePath(`/product/${sold.slug}`)
      const catSlug = sold?.categories?.slug
      if (catSlug) revalidatePath(`/category/${catSlug}`)
    }

    // Listing pages aggregate many products — refresh them once if anything changed.
    if (productIdsToCheck.size > 0) {
      revalidatePath('/')
      revalidatePath('/products')
    }

    // ── Step 14: Coupon increment (AFTER order succeeds, conditional & atomic) ─
    // Uses a DB-side conditional increment so concurrent uses can never push
    // used_count past max_uses.
    if (couponId !== null) {
      await supabaseAdmin.rpc('increment_coupon_usage', { p_coupon_id: couponId })
    }

    // ── Step 15: Order status history ─────────────────────────────────────────
    await supabaseAdmin.from('order_status_history').insert({
      order_id:   order.id,
      status:     'pending',
      changed_at: new Date().toISOString(),
    })

    // ── Step 16: Loyalty points ────────────────────────────────────────────────
    // Add a pending point for this order
    await supabaseAdmin.from('loyalty_points').insert({
      customer_phone: normalizedPhone,
      order_id:       order.id,
      status:         'pending',
      cycle_used:     false,
    })

    // If a discount was applied, mark the 3 used points
    if (loyaltyPointsToUpdate.length === 3) {
      await supabaseAdmin
        .from('loyalty_points')
        .update({ cycle_used: true })
        .in('id', loyaltyPointsToUpdate)
    }

    // ── Step 17: Meta CAPI — Purchase فور تأكيد الزبون للطلب ─────────────────
    // يُرسَل حدث Purchase من السيرفر مباشرة لحظة ضغط "تأكيد الطلب"، بنفس
    // event_id (رقم الطلب) الذي يستخدمه بكسل المتصفح فلا يُحسب الحدث مرّتين.
    // هكذا يصل الحدث لفيس بوك حتى لو حُجب البكسل أو غادر الزبون إلى واتساب.
    // Soft-fail: أي فشل هنا يُسجَّل فقط ولا يؤثّر على إنشاء الطلب إطلاقاً.
    try {
      const ip =
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        request.headers.get('x-real-ip') ||
        null
      // الكوكيز أولاً، ثم القيم المرسلة من المتصفح في جسم الطلب كاحتياط
      // (iOS يمسح كوكيز الجافاسكريبت بعد 7 أيام لكن localStorage يبقى)
      const fbp = request.cookies.get('_fbp')?.value ?? body.fbp ?? null
      const fbc = request.cookies.get('_fbc')?.value ?? body.fbc ?? null
      const clientUa = request.headers.get('user-agent')
      const sourceUrl = request.headers.get('referer')

      // نخزّن بيانات المتصفّح على الطلب (تبقى مفيدة للمراجعة وللطلبات القديمة)
      await supabaseAdmin
        .from('orders')
        .update({
          fb_fbp: fbp,
          fb_fbc: fbc,
          fb_client_ip: ip,
          fb_client_ua: clientUa,
          fb_event_source_url: sourceUrl,
        })
        .eq('id', order.id)

      const useUsd = (totalUsd ?? 0) > 0
      await sendPurchaseEvent({
        orderId: order.id,
        value: useUsd ? totalUsd : totalSyp,
        currency: useUsd ? 'USD' : 'SYP',
        customer: {
          phone: customer.phone,
          fullName: customer.full_name,
          city: customer.governorate,
        },
        contents: sanitizedItems.map((item) => ({
          id: item.product_id,
          quantity: item.quantity,
          item_price: useUsd ? item.unit_price_usd : item.unit_price_syp,
        })),
        clientUserAgent: clientUa,
        clientIpAddress: ip,
        fbp,
        fbc,
        eventSourceUrl: sourceUrl,
      })

      // علّم الطلب أنّ الحدث أُرسل حتى لا يُعاد إرساله عند تأكيد الأدمن لاحقاً
      await supabaseAdmin
        .from('orders')
        .update({ fb_purchase_sent: true })
        .eq('id', order.id)
    } catch (fbErr) {
      console.error('Meta CAPI Purchase-at-creation soft fail:', fbErr)
    }

    return NextResponse.json(
      { orderId: order.id, orderNumber: order.order_number },
      { status: 201 }
    )
  } catch (err) {
    console.error('Orders POST unexpected error:', err)
    return NextResponse.json({ error: 'حدث خطأ غير متوقع. يرجى المحاولة مرة أخرى.' }, { status: 500 })
  }
}
