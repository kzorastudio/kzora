'use client'

import { useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { X, ShoppingBag } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useCartStore } from '@/store/cartStore'
import { useCurrencyStore } from '@/store/currencyStore'
import { CartItem } from './CartItem'
import { CartSummary } from './CartSummary'
import { CouponInput } from './CouponInput'
import { useState } from 'react'
import { useStoreNav } from '@/components/layout/StoreNavProvider'

interface CartDrawerProps {
  className?: string
}

export function CartDrawer({ className }: CartDrawerProps) {
  const router = useRouter()
  const { isOpen, closeCart, items, itemCount, subtotalSyp, subtotalUsd } = useCartStore()
  const { currency } = useCurrencyStore()

  const [discountSyp, setDiscountSyp] = useState(0)
  const [discountUsd, setDiscountUsd] = useState(0)
  const [couponCode, setCouponCode] = useState<string | undefined>()
  const storeNav = useStoreNav()
  const [liveCouponsEnabled, setLiveCouponsEnabled] = useState<boolean | null>(null)
  const couponsEnabled = liveCouponsEnabled ?? storeNav?.couponsEnabled ?? true

  // The layout supplies the discount-code switch; check it again when the cart is
  // opened rather than on every page view.
  useEffect(() => {
    if (!isOpen) return
    fetch('/api/homepage/settings')
      .then(r => r.json())
      .then(d => { if (d.settings) setLiveCouponsEnabled(d.settings.coupons_enabled !== false) })
      .catch(() => {})
  }, [isOpen])

  const count = itemCount()
  const isEmpty = items.length === 0

  // Close on Escape key
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeCart()
    }
    if (isOpen) {
      document.addEventListener('keydown', handler)
      document.body.style.overflow = 'hidden'
    }
    return () => {
      document.removeEventListener('keydown', handler)
      document.body.style.overflow = ''
    }
  }, [isOpen, closeCart])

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

  const handleCheckout = () => {
    closeCart()
    router.push('/checkout')
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            key="cart-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="fixed inset-0 bg-black/30 backdrop-blur-[2px] z-40 md:hidden"
            onClick={closeCart}
            aria-hidden
          />

          {/* Drawer panel — slides in from RIGHT (RTL) */}
          <motion.aside
            key="cart-panel"
            dir="rtl"
            role="dialog"
            aria-modal
            aria-label="سلة التسوق"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 280 }}
            className={cn(
              'fixed top-0 right-0 bottom-0 z-50',
              'w-full max-w-[400px]',
              'bg-surface flex flex-col',
              'shadow-ambient-xl md:hidden',
              className
            )}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 bg-surface-container-lowest shrink-0">
              <div className="flex items-center gap-2">
                <ShoppingBag size={20} className="text-primary" />
                <h2 className="font-brand text-base font-semibold text-on-surface">
                  سلة التسوق
                </h2>
                {count > 0 && (
                  <span className="font-body text-xs font-bold tabular-nums bg-primary text-on-primary rounded-full w-5 h-5 flex items-center justify-center">
                    {count}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={closeCart}
                aria-label="إغلاق السلة"
                className={cn(
                  'w-8 h-8 rounded-full flex items-center justify-center',
                  'text-secondary hover:text-on-surface hover:bg-surface-container',
                  'transition-colors duration-150',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
                )}
              >
                <X size={18} />
              </button>
            </div>

            {/* Divider */}
            <div className="h-px bg-surface-container-high" />

            {/* Content */}
            {isEmpty ? (
              /* Empty state */
              <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6 text-center">
                <div className="w-20 h-20 rounded-full bg-surface-container flex items-center justify-center">
                  <ShoppingBag size={32} className="text-secondary opacity-50" />
                </div>
                <div className="space-y-1">
                  <p className="font-brand font-medium text-on-surface text-base">السلة فارغة</p>
                  <p className="font-brand text-secondary text-sm">
                    لم تضف أي منتجات بعد
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeCart}
                  className={cn(
                    'mt-2 h-10 px-6 rounded-xl text-sm font-brand font-semibold',
                    'bg-gradient-to-l from-[#785600] to-[#986D00] text-white',
                    'hover:from-[#986D00] hover:to-[#B8860B]',
                    'transition-all duration-200',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1'
                  )}
                >
                  تصفح المنتجات
                </button>
              </div>
            ) : (
              <>
                {/* Items list (scrollable) */}
                <div className="overflow-y-auto px-5 divide-y divide-surface-container-high" style={{ maxHeight: 'calc(100vh - 320px)' }}>
                  {items.map((item) => (
                    <CartItem
                      key={`${item.id}__${item.color ?? ''}__${item.size ?? ''}`}
                      item={item}
                    />
                  ))}
                </div>

                {/* Footer */}
                <div className="shrink-0 px-5 pb-6 pt-3 space-y-4 bg-surface-container-lowest">
                  {/* Coupon input — hidden when the store owner has switched discount codes off */}
                  {couponsEnabled && (
                    <CouponInput
                      onApply={handleCouponApply}
                      onRemove={handleCouponRemove}
                      currency={currency}
                      appliedCode={couponCode}
                    />
                  )}

                  {/* Divider */}
                  <div className="h-px bg-surface-container-high" />

                  {/* Summary */}
                  {(() => {
                    // Per-product multi-item discount calculation
                    const productQuantities: Record<string, number> = {}
                    items.forEach(item => {
                      productQuantities[item.id] = (productQuantities[item.id] || 0) + item.quantity
                    })

                    let multiItemDiscountSyp = 0
                    let multiItemDiscountUsd = 0

                    // For each product in cart, check its own discount settings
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

                    // Fallback calculation for USD if not explicitly set
                    if (multiItemDiscountSyp > 0 && multiItemDiscountUsd === 0) {
                      const syp = subtotalSyp()
                      const usd = subtotalUsd()
                      const ratio = syp > 0 ? usd / syp : 0
                      multiItemDiscountUsd = parseFloat((multiItemDiscountSyp * ratio).toFixed(2))
                    }

                    return (
                      <CartSummary
                        subtotalSyp={subtotalSyp()}
                        subtotalUsd={subtotalUsd()}
                        discountSyp={discountSyp}
                        discountUsd={discountUsd}
                        multiItemDiscountSyp={multiItemDiscountSyp}
                        multiItemDiscountUsd={multiItemDiscountUsd}
                        couponCode={couponCode}
                        currency={currency}
                      />
                    )
                  })()}

                  {/* Checkout CTA */}
                  <button
                    type="button"
                    onClick={handleCheckout}
                    className={cn(
                      'w-full h-12 rounded-xl font-brand font-semibold text-base',
                      'bg-gradient-to-l from-[#785600] to-[#986D00] text-white',
                      'hover:from-[#986D00] hover:to-[#B8860B]',
                      'shadow-sm hover:shadow-md active:scale-[0.99]',
                      'transition-all duration-200',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2'
                    )}
                  >
                    إتمام الطلب
                  </button>
                </div>
              </>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  )
}
