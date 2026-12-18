'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { shamCashDiscountSyp, shamCashBlockReason, toUsdAtOrderRatio } from '@/lib/orderExtras'
import { useRouter } from 'next/navigation'
import { Header } from '@/components/layout/Header'
import { Footer } from '@/components/layout/Footer'
import { WhatsAppFAB } from '@/components/layout/WhatsAppFAB'
import { CartDrawer } from '@/components/cart/CartDrawer'
import { CouponInput } from '@/components/cart/CouponInput'
import { LoyaltyStatus } from '@/components/checkout/LoyaltyStatus'
import CheckoutForm from '@/components/checkout/CheckoutForm'
import OrderSummaryPanel from '@/components/checkout/OrderSummaryPanel'
import { useCartStore } from '@/store/cartStore'
import { useCurrencyStore } from '@/store/currencyStore'
import {
  trackInitiateCheckout,
  trackPurchase,
  trackAddPaymentInfo,
  setFbAdvancedMatching,
  getFbBrowserData,
} from '@/lib/analytics'
import { buildWhatsAppUrl } from '@/lib/whatsapp'
import { resolveShippingName } from '@/lib/utils'
import type { CheckoutFormData } from '@/lib/validators'
import type { CreateOrderPayload, HomepageSettings } from '@/types'
import toast from 'react-hot-toast'
import Link from 'next/link'
import { ShoppingBag } from 'lucide-react'

export default function CheckoutPage() {
  const router = useRouter()
  const { items, clearCart, subtotalSyp, subtotalUsd, isOpen } = useCartStore()
  const { currency } = useCurrencyStore()

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [mounted,      setMounted]      = useState(false)
  const [shippingMethods, setShippingMethods] = useState<any[]>([])

  // Coupon state
  const [couponCode,   setCouponCode]   = useState<string | undefined>()
  const [discountSyp,  setDiscountSyp]  = useState(0)
  const [discountUsd,  setDiscountUsd]  = useState(0)
  const [settings,     setSettings]     = useState<HomepageSettings | null>(null)
  const [deliveryType, setDeliveryType] = useState<'pickup' | 'delivery' | 'shipping' | null>(null)
  const [selectedGovernorate, setSelectedGovernorate] = useState('')
  const [selectedShippingCompany, setSelectedShippingCompany] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'cod' | 'sham_cash'>('cod')

  // Loyalty state
  const [phone, setPhone] = useState('')
  const [loyaltyInfo, setLoyaltyInfo] = useState<{ confirmedCount: number; pendingCount: number; hasDiscount: boolean; discountAmount: number } | null>(null)
  // «رفض الاستلام»: this phone must prepay with Sham Cash (cash on delivery hidden).
  const [prepayRequired, setPrepayRequired] = useState(false)

  useEffect(() => {
    if (phone.length < 9) {
      setLoyaltyInfo(null)
      setPrepayRequired(false)
      return
    }

    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/loyalty?phone=${encodeURIComponent(phone)}&t=${Date.now()}`, {
          cache: 'no-store'
        })
        if (res.ok) {
          const data = await res.json()
          setLoyaltyInfo({
            confirmedCount: data.confirmed_count,
            pendingCount: data.pending_count,
            hasDiscount: data.has_discount,
            discountAmount: data.discount_amount, // 1000 SYP
          })
          setPrepayRequired(data.prepay_required === true)
        }
      } catch (err) {}
    }, 800)

    return () => clearTimeout(timer)
  }, [phone])

  const handlePhoneChange = useCallback((newPhone: string) => {
    setPhone(newPhone)
  }, [])

  useEffect(() => {
    fetch('/api/homepage/settings')
      .then(r => r.json())
      .then(d => setSettings(d.settings))
      .catch(() => {})
  }, [])

  useEffect(() => {
    setMounted(true)
    fetch(`/api/shipping?t=${Date.now()}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(d => setShippingMethods(d.methods || []))
      .catch(() => {})
  }, [])

  // Meta Pixel + GA — تتبّع بدء إتمام الطلب (مرّة واحدة عند دخول الصفحة بسلة غير فارغة)
  const initiateTracked = useRef(false)
  useEffect(() => {
    if (initiateTracked.current) return
    if (items.length === 0) return
    initiateTracked.current = true
    trackInitiateCheckout(items, subtotalUsd(), subtotalSyp())
  }, [items, subtotalUsd, subtotalSyp])

  const handleCouponApply = useCallback(
    (code: string, dSyp: number, dUsd: number) => {
      setCouponCode(code)
      setDiscountSyp(dSyp)
      setDiscountUsd(dUsd)
    },
    []
  )

  const handleCouponRemove = useCallback(() => {
    setCouponCode(undefined)
    setDiscountSyp(0)
    setDiscountUsd(0)
  }, [])

  const sub_syp = subtotalSyp()
  const sub_usd = subtotalUsd()


  const totalItemsCount = items.reduce((acc, item) => acc + item.quantity, 0)

  // Shipping fee calculation for both display and submission
  let shippingFeeSyp = 0
  let shippingFeeUsd = 0
  let shippingFeeDetermined = false

  // Shipping/Delivery fee calculation
  if (settings) {
    if (deliveryType === 'pickup') {
      // Aleppo pickup from the delivery office — flat fee set in the admin panel
      shippingFeeSyp = settings.pickup_fee_syp || 0
      shippingFeeUsd = settings.pickup_fee_usd || 0
      shippingFeeDetermined = false
    } else if (deliveryType === 'delivery') {
      // Aleppo Delivery is ALWAYS a flat fee
      shippingFeeSyp = settings.delivery_fee_syp || 0
      shippingFeeUsd = settings.delivery_fee_usd || 0
      shippingFeeDetermined = false
    } else if (deliveryType === 'shipping') {
      // Shipping to Governorates
      // RULE: 4+ items go to WhatsApp
      if (totalItemsCount >= 4) {
        shippingFeeSyp = 0
        shippingFeeUsd = 0
        shippingFeeDetermined = true
      } else {
        // Strict piece-based shipping logic from Admin Panel
        if (totalItemsCount === 1) {
          shippingFeeSyp = settings.shipping_fee_1_piece_syp || 0
          shippingFeeUsd = settings.shipping_fee_1_piece_usd || 0
        } else if (totalItemsCount === 2) {
          shippingFeeSyp = settings.shipping_fee_2_pieces_syp || 0
          shippingFeeUsd = settings.shipping_fee_2_pieces_usd || 0
        } else {
          // Exactly 3 pieces
          shippingFeeSyp = settings.shipping_fee_3_plus_pieces_syp || 0
          shippingFeeUsd = settings.shipping_fee_3_plus_pieces_usd || 0
          if (shippingFeeSyp === 0) shippingFeeDetermined = true
        }
      }
    } else {
      // No selection yet
      shippingFeeSyp = 0
      shippingFeeUsd = 0
      shippingFeeDetermined = false
    }
  }

  // Multi-item discount calculation (per-product)
  let multiItemDiscountSyp = 0
  let multiItemDiscountUsd = 0
  {
    const productQuantities: Record<string, number> = {}
    items.forEach(item => {
      productQuantities[item.id] = (productQuantities[item.id] || 0) + item.quantity
    })

    // For each unique product, check its own discount settings
    const processedProducts = new Set<string>()
    items.forEach(item => {
      if (processedProducts.has(item.id)) return
      processedProducts.add(item.id)

      if (!item.multi_discount_enabled) return

      const qty = productQuantities[item.id] || 0
      if (qty === 2) {
        multiItemDiscountSyp += item.multi_discount_2_items_syp || 0
        multiItemDiscountUsd += item.multi_discount_2_items_usd || 0
      } else if (qty >= 3) {
        multiItemDiscountSyp += item.multi_discount_3_plus_syp || 0
        multiItemDiscountUsd += item.multi_discount_3_plus_usd || 0
      }
    })

    if (multiItemDiscountSyp > 0 && multiItemDiscountUsd === 0) {
      const ratio = sub_syp > 0 ? sub_usd / sub_syp : 0
      multiItemDiscountUsd = parseFloat((multiItemDiscountSyp * ratio).toFixed(2))
    }
  }

  // Loyalty calculations
  let loyaltyDiscountSyp = loyaltyInfo?.hasDiscount ? 1000 : 0
  let loyaltyDiscountUsd = 0
  if (loyaltyDiscountSyp > 0) {
    const ratio = sub_syp > 0 ? sub_usd / sub_syp : 0
    loyaltyDiscountUsd = parseFloat((loyaltyDiscountSyp * ratio).toFixed(2))
  }

  // Sham Cash discount — amount set by the store owner (mirrors POST /api/orders)
  const shamCashCtx = {
    coupon:  discountSyp > 0,
    loyalty: loyaltyDiscountSyp > 0,
    multi:   multiItemDiscountSyp > 0,
    refused: prepayRequired,
  }
  const shamCashNote = shamCashBlockReason(settings, shamCashCtx)
  const shamCashDiscSyp = shamCashDiscountSyp(settings, paymentMethod, shamCashCtx)
  const shamCashDiscUsd = toUsdAtOrderRatio(shamCashDiscSyp, sub_syp, sub_usd)

  const handleSubmit = useCallback(
    async (formData: CheckoutFormData) => {
      if (items.length === 0) {
        toast.error('السلة فارغة')
        return
      }

      setIsSubmitting(true)

      // Advanced Matching — نمرّر بيانات العميل للبكسل (يهشّرها بنفسه) قبل إطلاق
      // أحداث AddPaymentInfo و Purchase، فترتفع جودة المطابقة لدى ميتا.
      setFbAdvancedMatching({
        phone: formData.phone,
        fullName: formData.full_name,
        city: formData.governorate ?? undefined,
      })

      // الإجماليات النهائية (تُستخدم في أحداث التتبّع أدناه)
      const finalTotalUsd = Math.max(0, parseFloat((sub_usd - discountUsd - loyaltyDiscountUsd - multiItemDiscountUsd - shamCashDiscUsd + shippingFeeUsd).toFixed(2)))
      const finalTotalSyp = Math.max(0, sub_syp - discountSyp - loyaltyDiscountSyp - multiItemDiscountSyp - shamCashDiscSyp + shippingFeeSyp)
      const useUsd = finalTotalUsd > 0

      // AddPaymentInfo — الزبون أكمل بياناته وضغط تأكيد الطلب
      trackAddPaymentInfo(items, useUsd ? finalTotalUsd : finalTotalSyp, useUsd ? 'USD' : 'SYP')

      try {
        // معرّفات فيس بوك (fbp/fbc) تُرسل مع الطلب كاحتياط إن لم تصل الكوكيز
        const fbData = getFbBrowserData()

        const payload: CreateOrderPayload = {
          items: items.map((item) => ({
            product_id:    item.id,
            product_name:  item.name,
            product_image: item.image ?? null,
            color:         item.color ?? null,
            size:          item.size  ?? null,
            quantity:      item.quantity,
            unit_price_syp: item.discount_price_syp ?? item.price_syp,
            unit_price_usd: item.discount_price_usd ?? item.price_usd,
          })),
          customer: {
            full_name:   formData.full_name,
            phone:       formData.phone,
            governorate: formData.governorate ?? '',
            address:     formData.address ?? '',
            center_name: formData.center_name ?? null,
          },
          // CheckoutForm already turned 'pickup' into delivery + shipping_company 'pickup'
          delivery_type: formData.delivery_type as 'delivery' | 'shipping',
          shipping_company: (formData.shipping_company as string) ?? null,
          payment_method:   formData.payment_method,
          payment_transaction_id: formData.payment_transaction_id ?? undefined,
          shipping_fee_determined: shippingFeeDetermined,
          coupon_code:      couponCode,
          currency_used:    currency,
          notes:            formData.notes ?? undefined,
          fbp:              fbData.fbp,
          fbc:              fbData.fbc,
          consent_accepted: formData.consent_accepted === true,
        }


        const res  = await fetch('/api/orders', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify(payload),
        })

        const data = await res.json()

        if (!res.ok) {
          // The server is the real check; show the prepay-only form if it says so.
          if (data.code === 'PREPAY_REQUIRED') setPrepayRequired(true)
          toast.error(data.error ?? 'حدث خطأ أثناء تأكيد الطلب')
          return
        }

        const { orderId, orderNumber } = data as { orderId: string; orderNumber: string }

        // Purchase — يُطلق فوراً عند ضغط "تأكيد الطلب" على البكسل (المتصفح) وعلى
        // GA معاً. eventID = رقم الطلب ليُطابق حدث السيرفر (CAPI) فلا يُحسب مرّتين.
        trackPurchase(
          orderId,
          useUsd ? finalTotalUsd : finalTotalSyp,
          items,
          useUsd ? 'USD' : 'SYP'
        )

        // Find shipping company display name dynamically
        const shippingSlug = (formData.shipping_company as string) ?? ''
        const shippingMethod = shippingMethods.find((m: any) => m.slug === shippingSlug)
        const shippingCompanyName = shippingMethod?.name || resolveShippingName(shippingSlug)

        // WhatsApp URL
        const whatsappUrl = buildWhatsAppUrl({
          orderNumber,
          customerName:    formData.full_name,
          customerPhone:   formData.phone,
          governorate:     formData.governorate ?? '',
          centerName:      formData.center_name,
          address:         formData.address ?? '',
          deliveryType:    formData.delivery_type as 'delivery' | 'shipping',
          shippingCompany: shippingSlug,
          shippingCompanyName,
          items,
          couponCode,
          discountSyp:     discountSyp || undefined,
          discountUsd:     discountUsd || undefined,
          loyaltyDiscountSyp,
          loyaltyDiscountUsd,
          multiItemDiscountSyp,
          multiItemDiscountUsd,
          shamCashDiscountSyp: shamCashDiscSyp,
          shamCashDiscountUsd: shamCashDiscUsd,
          shippingFeeSyp,
          shippingFeeUsd,
          shippingFeeDetermined,
          subtotalSyp:     sub_syp,
          subtotalUsd:     sub_usd,
          totalSyp:        Math.max(0, sub_syp - discountSyp - loyaltyDiscountSyp - multiItemDiscountSyp - shamCashDiscSyp + shippingFeeSyp),
          totalUsd:        Math.max(0, parseFloat((sub_usd - discountUsd - loyaltyDiscountUsd - multiItemDiscountUsd - shamCashDiscUsd + shippingFeeUsd).toFixed(2))),
          currency,
          paymentMethod:   formData.payment_method,
          paymentTransactionId: formData.payment_transaction_id ?? undefined,
          shamCashNumber:  settings?.sham_cash_number ?? undefined,
          loyaltyPointsCount: loyaltyInfo?.confirmedCount ?? 0,
          notes:           formData.notes ?? undefined,
        })

        // Clear cart first (no further UI state depends on it)
        clearCart()

        // Use direct assignment for iOS. Safari often blocks window.open() or a.click() 
        // if they are called after an 'await' because the user gesture expires.
        // Direct location modification forces the deep link to process correctly.
        window.location.href = whatsappUrl

        // Allow time for iOS to hand off to the WhatsApp App before we navigate the DOM behind it.
        setTimeout(() => {
          router.push(`/order-success/${orderId}`)
        }, 800)
      } catch (err) {
        console.error('Checkout error:', err)
        toast.error('حدث خطأ غير متوقع. يرجى المحاولة مجدداً.')
      } finally {
        setIsSubmitting(false)
      }
    },
    [
      items, couponCode, discountSyp, discountUsd, currency, clearCart, 
      router, sub_syp, sub_usd, shippingMethods, settings, deliveryType,
      loyaltyDiscountSyp, loyaltyDiscountUsd, 
      multiItemDiscountSyp, multiItemDiscountUsd,
      shamCashDiscSyp, shamCashDiscUsd,
      shippingFeeSyp, shippingFeeUsd, shippingFeeDetermined
    ]
  )

  // Avoid hydration mismatch — render empty cart check only after mount
  if (!mounted) {
    return (
      <>
        <Header />
        <main className="min-h-screen bg-[#FAF8F5] flex items-center justify-center pt-36">
          <div className="w-8 h-8 rounded-full border-4 border-primary border-t-transparent animate-spin" />
        </main>
        <Footer />
      </>
    )
  }

  // Empty cart redirect
  if (items.length === 0) {
    return (
      <>
        <Header />
        <main
          dir="rtl"
          className="min-h-screen bg-[#FAF8F5] flex flex-col items-center justify-center gap-5 px-4 text-center pt-36"
        >
          <div className="w-20 h-20 rounded-full bg-[#F2EDE6] flex items-center justify-center">
            <ShoppingBag size={32} className="text-[#9E9890]" />
          </div>
          <h1 className="font-arabic text-2xl font-bold text-[#1A1A1A]">السلة فارغة</h1>
          <p className="font-arabic text-[#6B6560] text-sm max-w-xs">
            لم تضف أي منتجات إلى السلة بعد. تصفح المنتجات وأضف ما يعجبك.
          </p>
          <Link
            href="/products"
            className={[
              'h-11 px-8 rounded-xl flex items-center gap-2',
              'bg-gradient-to-l from-[#785600] to-[#986D00] text-white',
              'font-arabic font-semibold text-sm',
              'hover:from-[#986D00] hover:to-[#B8860B] transition-all duration-200',
            ].join(' ')}
          >
            تصفح المنتجات
          </Link>
        </main>
        <Footer />
        <WhatsAppFAB />
      </>
    )
  }


  return (
    <>
      <Header />

      <main dir="rtl" className="min-h-screen bg-[#FAF8F5] pt-[180px] pb-16">
        <div className="max-w-screen-xl mx-auto px-4 md:px-8 lg:px-16">
          {/* Page heading — centered */}
          <div className="text-center mb-10">
            <h1 className="font-arabic text-3xl md:text-4xl font-bold text-[#1A1A1A]">إتمام الطلب</h1>
            <p className="font-arabic text-[#6B6560] text-sm mt-2">
              يرجى تزويدنا بتفاصيل الشحن لإتمام عملية الشراء
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Form column — 8 cols (right side in RTL) */}
            <div className="lg:col-span-8">
              <CheckoutForm
                onSubmit={handleSubmit}
                isSubmitting={isSubmitting}
                settings={settings}
                shippingMethods={shippingMethods}
                onDeliveryTypeChange={setDeliveryType}
                onPhoneChange={handlePhoneChange}
                onGovernorateChange={setSelectedGovernorate}
                onShippingCompanyChange={setSelectedShippingCompany}
                onPaymentMethodChange={setPaymentMethod}
                prepayOnly={prepayRequired}
                shamCashNote={shamCashNote}
              />
            </div>

            {/* Summary column — 4 cols (left side in RTL) */}
            <div className="lg:col-span-4">
              <div className="sticky top-28 space-y-4">
                {/* Order summary panel */}
                <OrderSummaryPanel
                  items={items}
                  subtotalSyp={sub_syp}
                  subtotalUsd={sub_usd}
                  discountSyp={discountSyp}
                  discountUsd={discountUsd}
                  couponCode={couponCode}
                  currency={currency}
                  isSubmitting={isSubmitting}
                  shippingFeeSyp={shippingFeeSyp}
                  shippingFeeUsd={shippingFeeUsd}
                  shippingFeeDetermined={shippingFeeDetermined}
                  deliveryType={deliveryType}
                  loyaltyDiscountSyp={loyaltyDiscountSyp}
                  loyaltyDiscountUsd={loyaltyDiscountUsd}
                  multiItemDiscountSyp={multiItemDiscountSyp}
                  multiItemDiscountUsd={multiItemDiscountUsd}
                  shamCashDiscountSyp={shamCashDiscSyp}
                  shamCashDiscountUsd={shamCashDiscUsd}
                />

                {/* Coupon — hidden when the store owner has switched discount codes off */}
                {settings?.coupons_enabled !== false && (
                  <div className="bg-white rounded-2xl p-5 shadow-[0_2px_20px_rgba(27,28,26,0.06)] border border-[#F0EBE3]">
                    <CouponInput
                      onApply={handleCouponApply}
                      onRemove={handleCouponRemove}
                      currency={currency}
                      appliedCode={couponCode}
                    />
                  </div>
                )}

                {/* Loyalty Status */}
                {loyaltyInfo && (
                  <div className="bg-white rounded-2xl p-5 shadow-[0_2px_20px_rgba(27,28,26,0.06)] border border-[#F0EBE3]">
                    <LoyaltyStatus 
                      confirmedCount={loyaltyInfo.confirmedCount}
                      pendingCount={loyaltyInfo.pendingCount}
                      hasDiscount={loyaltyInfo.hasDiscount}
                      currency={currency}
                      discountAmountSyp={1000}
                      discountAmountUsd={loyaltyDiscountUsd}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      <Footer />
      <WhatsAppFAB />
      <CartDrawer />
    </>
  )
}
