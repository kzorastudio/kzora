'use client'

import { useState, useLayoutEffect, useRef, useCallback } from 'react'
import { formatDate } from '@/lib/utils'
import type { OrderFull } from '@/types'
import BarcodeSVG from '@/components/admin/BarcodeSVG'
import QRCodeSVG from '@/components/admin/QRCodeSVG'
import { resolveShippingName, useShippingNames } from '@/lib/shippingNames'
import { PICKUP_SLUG } from '@/lib/pickup'

const SHIPPING_DISPLAY: Record<string, string> = {
  karam: 'كرم للشحن',
  qadmous: 'قدموس للشحن',
  masarat: 'مسارات للشحن',
  delivery: 'توصيل عادي (داخل المدينة)',
  pickup: 'استلام من المكتب',
  shipping: 'شحن شركات',
}

/** Physical die-cut label: 100mm × 150mm, with a 3mm safe area on each side. */
export const LABEL_W_MM = 100
export const LABEL_H_MM = 150
export const LABEL_PAD_MM = 3

/** Auto-fit bounds. Short orders grow to fill the label, long orders shrink to fit one label. */
const MAX_SCALE = 1.35
const MIN_SCALE = 0.4

/* ------------------------------------------------------------------ */
/* Money / totals                                                      */
/* ------------------------------------------------------------------ */

export function computeTotals(o: OrderFull) {
  const cur = o.currency_used === 'USD' ? '$' : 'ل.س'
  const sub = o.currency_used === 'USD' ? o.subtotal_usd : o.subtotal_syp
  const ship = o.currency_used === 'USD' ? o.shipping_fee_usd : o.shipping_fee_syp
  const discount = o.currency_used === 'USD' ? o.discount_amount_usd || 0 : o.discount_amount_syp || 0
  const isAleppo = o.customer_governorate === 'حلب' || o.delivery_type === 'delivery'

  // Aleppo orders include the delivery fee. Everywhere else the invoice total is
  // products minus discount only (shipping is paid to the shipping company).
  const orderTotal = isAleppo ? Math.max(0, sub - discount + ship) : Math.max(0, sub - discount)

  const isPrepaid = o.payment_method === 'sham_cash' || (o as any).payment_status === 'paid'

  return {
    cur,
    sub,
    ship,
    discount,
    isAleppo,
    orderTotal,
    isPrepaid,
    amountToCollect: isPrepaid ? 0 : orderTotal,
  }
}

/* ------------------------------------------------------------------ */
/* Receipt body — shared by the label and A4 modes                     */
/* ------------------------------------------------------------------ */

/**
 * Detects whether an order belongs to "Electro Store" (الكترو ستور):
 * 1. Product name matches 'حفافة' or 'الكترو'
 * 2. Specific product ID: '8c2e50da-639d-4ccc-8720-acea641c9592'
 * 3. Any item has category matching 'منزل' / 'household' / 'home' / 'electro'
 * 4. Any item is draft and has no category (category_id === null)
 */
export function isElectroOrder(o: OrderFull): boolean {
  return (o.items || []).some((it: any) => {
    if (it.product_name && it.product_name.includes('حفافة')) return true
    if (it.product_id === '8c2e50da-639d-4ccc-8720-acea641c9592') return true
    const catName = it.product?.category?.name_ar || ''
    const catSlug = it.product?.category?.slug || ''
    if (
      catName.includes('منزل') ||
      catName.includes('الكترو') ||
      catSlug.includes('home') ||
      catSlug.includes('household') ||
      catSlug.includes('electro')
    ) {
      return true
    }
    if (it.product && it.product.is_published === false && it.product.category_id === null) {
      return true
    }
    return false
  })
}

export function ReceiptBody({ o, compact }: { o: OrderFull; compact: boolean }) {
  const isElectro = isElectroOrder(o)
  const shippingNames = useShippingNames()
  const { cur, sub, ship, discount, isAleppo, orderTotal, isPrepaid, amountToCollect } = computeTotals(o)
  // "الشحن مجاني" for orders whose products cost nothing (e.g. an exchange)
  // AND whose shipping fee was set to 0. A 0 fee that is "تتحدد مع البائع",
  // or office pickup, is not free shipping.
  // Also for Sham Cash orders placed on the website: checkout tells the customer to
  // transfer the full total, which already includes the shipping fee, so the
  // courier must not charge shipping again. Excluded: a fee still "to be agreed
  // with the seller" (not in the transfer), office pickup, and staff-entered
  // orders (the transferred amount there is whatever staff agreed by hand).
  const prepaidShipping =
    o.payment_method === 'sham_cash' &&
    !o.created_by_admin_id &&
    !o.shipping_fee_determined &&
    o.shipping_company !== PICKUP_SLUG
  const freeShipping =
    prepaidShipping ||
    (Math.max(0, sub - discount) === 0 &&
      ship === 0 &&
      !o.shipping_fee_determined &&
      o.shipping_company !== PICKUP_SLUG)
  const totalPieces = (o.items || []).reduce((n, it) => n + (it.quantity || 0), 0)

  // Base sizes for the thermal label. The auto-fit scaler adjusts from here.
  const s = compact
    ? {
        title: 'text-[15px]',
        sub: 'text-[7.5px]',
        badge: 'text-[10px]',
        rowLabel: 'text-[8px]',
        rowValue: 'text-[10px]',
        rowValueBig: 'text-[12px]',
        table: 'text-[9px]',
        totalLabel: 'text-[8.5px]',
        totalValue: 'text-[19px]',
        foot: 'text-[7.5px]',
        gap: 'space-y-[3px]',
        pad: 'p-[4px]',
        barcodeH: 34,
        // Big enough that each QR module still spans several printer dots at 203 dpi
        // once the auto-fit zoom shrinks a long receipt.
        qr: 66,
      }
    : {
        title: 'text-2xl',
        sub: 'text-[11px]',
        badge: 'text-sm',
        rowLabel: 'text-[11px]',
        rowValue: 'text-[13px]',
        rowValueBig: 'text-base',
        table: 'text-xs',
        totalLabel: 'text-xs',
        totalValue: 'text-2xl',
        foot: 'text-[10px]',
        gap: 'space-y-1.5',
        pad: 'p-2',
        barcodeH: 48,
        qr: 68,
      }

  const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="flex justify-between items-baseline gap-2 border-b border-gray-400 pb-[2px]">
      <span className={`font-bold text-gray-700 shrink-0 ${s.rowLabel}`}>{label}</span>
      <span className={`font-black text-black text-left ${s.rowValue}`}>{children}</span>
    </div>
  )

  return (
    <div className="font-arabic text-black">
      {/* Header */}
      <div className="flex items-center justify-between border-b-2 border-black pb-[3px] mb-[3px]">
        <div className="min-w-0">
          <h1 className={`font-black tracking-tight text-black leading-none ${s.title}`}>
            {isElectro ? 'الكترو ستور — ELECTRO STORE' : 'كزورا — KZORA'}
          </h1>
          <p className={`font-bold text-black leading-none mt-[2px] ${s.sub}`}>إيصال طلبية ومستند تسليم</p>
        </div>
        <div className="text-left shrink-0">
          <span className={`inline-block bg-black text-white px-[5px] py-[1px] font-black rounded ${s.badge}`}>
            {o.order_number}
          </span>
          <p className={`font-bold mt-[2px] text-black leading-none ${s.sub}`}>{formatDate(o.created_at)}</p>
        </div>
      </div>

      {/* Barcode */}
      <div className="flex justify-center py-[2px] border-b border-dashed border-black">
        <BarcodeSVG value={o.order_number} height={s.barcodeH} showText={true} />
      </div>

      {/* Recipient */}
      <div className={`border-2 border-black my-[4px] ${s.pad} ${s.gap}`}>
        <div className="flex justify-between items-baseline gap-2 border-b border-gray-400 pb-[2px]">
          <span className={`font-bold text-gray-700 shrink-0 ${s.rowLabel}`}>المستلم:</span>
          <span className={`font-black text-black text-left ${s.rowValueBig}`}>{o.customer_full_name}</span>
        </div>
        <div className="flex justify-between items-baseline gap-2 border-b border-gray-400 pb-[2px]">
          <span className={`font-bold text-gray-700 shrink-0 ${s.rowLabel}`}>الهاتف:</span>
          <span className={`font-black text-black text-left ${s.rowValueBig}`} dir="ltr">
            {o.customer_phone}
          </span>
        </div>
        <Row label="المحافظة / المدينة:">{o.customer_governorate}</Row>
        {o.center_name && <Row label="المركز / الفرع:">{o.center_name}</Row>}
        {isAleppo && o.customer_address && (
          <div className="pt-[2px]">
            <span className={`font-bold text-gray-700 block ${s.rowLabel}`}>العنوان التفصيلي:</span>
            <span className={`font-black text-black block leading-snug ${s.rowValue}`}>{o.customer_address}</span>
          </div>
        )}
        <Row label="طريقة الشحن:">
          {shippingNames?.[o.shipping_company || ''] || SHIPPING_DISPLAY[o.shipping_company || ''] || resolveShippingName(o.shipping_company, shippingNames, 'توصيل')}
        </Row>
        <Row label="طريقة الدفع:">{isPrepaid ? 'مدفوع مسبقاً (شام كاش)' : 'عند الاستلام (COD)'}</Row>
      </div>

      {/* Items */}
      <div className="my-[4px]">
        <div className={`flex items-center justify-between border-b border-black pb-[1px] mb-[2px] font-black text-black ${s.rowLabel}`}>
          <span>محتويات الطلبية:</span>
          {/* Total piece count, boxed, so a multi-piece parcel is never packed short */}
          {totalPieces > 1 && (
            <span className="border-2 border-black px-[4px] leading-tight">
              عدد القطع الكلي: {totalPieces}
            </span>
          )}
        </div>
        <table className={`w-full text-right border-collapse ${s.table}`}>
          <thead>
            <tr className="border-b border-black font-black text-black">
              <th className="py-[2px] text-center">الكمية</th>
              <th className="py-[2px] text-center">{isElectro ? 'اللون' : 'اللون/المقاس'}</th>
              <th className="py-[2px] text-right">المنتج</th>
              <th className="py-[2px] text-left">السعر</th>
            </tr>
          </thead>
          <tbody>
            {(o.items || []).map((it) => {
              const unit = o.currency_used === 'USD' ? it.unit_price_usd : it.unit_price_syp
              const multi = it.quantity > 1
              return (
                <tr key={it.id} className="border-b border-gray-300 font-bold text-black align-top">
                  <td className="py-[2px] text-center font-black text-black">
                    {multi ? (
                      <span className="inline-block border-2 border-black rounded px-[3px] leading-tight">{it.quantity}</span>
                    ) : it.quantity}
                  </td>
                  <td className="py-[2px] text-center text-gray-800 leading-snug">
                    {isElectro
                      ? (it.color || '—')
                      : ([it.color, it.size].filter(Boolean).join(' / ') || '—')}
                  </td>
                  <td className="py-[2px] font-bold text-black leading-snug">
                    {it.product_name}
                    {/* More than one of the same product: a loud "× N" right after the name */}
                    {multi && (
                      <span
                        dir="ltr"
                        className="inline-block mr-[4px] border-2 border-black rounded px-[3px] font-black leading-tight whitespace-nowrap"
                      >
                        × {it.quantity}
                      </span>
                    )}
                  </td>
                  <td className="py-[2px] text-left font-black text-black whitespace-nowrap">
                    {(unit * it.quantity).toLocaleString()} {cur}
                    {multi && (
                      <span className={`block font-bold text-gray-700 ${s.foot}`} dir="ltr">
                        {it.quantity} × {unit.toLocaleString()}
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Totals */}
      <div className="mt-[4px] space-y-[2px]">
        <div className={`flex justify-between font-bold text-black ${s.rowLabel}`}>
          <span>مجموع المنتجات:</span>
          <span>
            {sub.toLocaleString()} {cur}
          </span>
        </div>
        {o.notes && (
          <div className={`my-[3px] p-[3px] border border-black text-black ${s.foot}`}>
            <span className="font-black block">ملاحظات:</span>
            <span className="font-bold leading-snug">{o.notes}</span>
          </div>
        )}
        {discount > 0 && (
          <div className={`flex justify-between font-bold text-black ${s.rowLabel}`}>
            <span>الخصم:</span>
            <span>
              - {discount.toLocaleString()} {cur}
            </span>
          </div>
        )}
        {(() => {
          // Part of the discount above, shown so the customer sees why they paid less.
          const sham = (o.currency_used === 'USD' ? o.sham_cash_discount_usd : o.sham_cash_discount_syp) || 0
          return sham > 0 ? (
            <div className={`flex justify-between font-bold text-black ${s.rowLabel}`}>
              <span>منه حسم شام كاش:</span>
              <span>
                - {sham.toLocaleString()} {cur}
              </span>
            </div>
          ) : null
        })()}
        {isAleppo && ship > 0 && (
          <div className={`flex justify-between font-bold text-black ${s.rowLabel}`}>
            <span>أجور التوصيل (حلب فقط):</span>
            <span>
              {ship.toLocaleString()} {cur}
            </span>
          </div>
        )}

        {/* Amount to collect — outlined, not filled. Thermal printers and Chrome's
            "background graphics" setting can drop filled backgrounds, which would
            make white-on-black text vanish. Black-on-white always prints. */}
        <div className="mt-[4px] border-[3px] border-black p-[4px] text-center">
          <p className={`font-black uppercase tracking-wide text-black ${s.totalLabel}`}>
            {isPrepaid
              ? 'المبلغ المطلوب قبضه من العميل — مدفوع مسبقاً'
              : orderTotal === 0
              ? (freeShipping
                  ? 'المبلغ المطلوب قبضه من العميل — طلب تبديل / مجاني'
                  // shipping still has a fee, so nothing about this order is "free"
                  : 'المبلغ المطلوب قبضه من العميل — طلب تبديل')
              : 'المبلغ المطلوب قبضه من العميل'}
          </p>
          <p className={`font-black tracking-tight text-black leading-none mt-[2px] ${s.totalValue}`}>
            {amountToCollect.toLocaleString()} {cur}
          </p>
          {/* Product value 0 and shipping 0: say "free shipping" in the same box as
              the amount, right under it, where staff always look. */}
          {freeShipping && (
            <div className="mt-[3px] pt-[3px] border-t-2 border-dashed border-black text-black">
              <p className={`font-black leading-tight ${s.title}`}>
                {isAleppo ? 'التوصيل مجاني' : 'الشحن مجاني'}
              </p>
              <p className={`font-black leading-tight mt-[1px] ${s.totalLabel}`}>
                لا تُؤخذ أجور {isAleppo ? 'توصيل' : 'شحن'} من الزبون
              </p>
            </div>
          )}
          {isPrepaid && o.payment_transaction_id && (
            <p className={`font-mono font-bold text-black mt-[2px] ${s.foot}`}>
              رقم العملية: {o.payment_transaction_id}
            </p>
          )}
        </div>
      </div>

      {/* Footer */}
      {isElectro ? (
        <div className="mt-[5px] pt-[3px] border-t-2 border-black flex items-center justify-between gap-2 text-black">
          <div className="flex-1 min-w-0">
            <p className={`font-black text-black ${s.rowLabel}`}>متجر الكترو ستور — Electro Store</p>
            <p className={`font-bold text-black leading-snug mt-[2px] ${s.foot}`}>
              شكراً لتعاملكم واختياركم متجرنا! لأي استفسار يرجى التواصل مع صفحتنا.
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-[5px] pt-[3px] border-t-2 border-black flex items-center justify-between gap-2 text-black">
          <div className="flex-1 min-w-0">
            <p className={`font-black text-black ${s.rowLabel}`}>متجر كزورا — Kzora Store</p>
            <p className={`font-bold text-black leading-snug mt-[2px] ${s.foot}`}>
              بإمكانك تسوق المزيد عبر الرابط:{' '}
              <span dir="ltr" className="font-mono font-black underline">
                https://www.kzora.co/
              </span>
            </p>
            <p className={`font-bold text-black leading-snug mt-[1px] ${s.foot}`}>
              شكراً لتسوقكم معنا! لأي استفسار:{' '}
              <span dir="ltr" className="font-mono font-black">
                0964514765
              </span>
            </p>
          </div>
          <div className="flex flex-col items-center shrink-0">
            <QRCodeSVG value="https://www.kzora.co/" size={s.qr} />
            <span dir="ltr" className={`font-mono font-bold mt-[1px] text-black ${s.foot}`}>
              kzora.co
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* One 100×150mm label with auto-fit                                   */
/* ------------------------------------------------------------------ */

export function LabelPage({ o }: { o: OrderFull }) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)

  const fit = useCallback(() => {
    const viewport = viewportRef.current
    const inner = innerRef.current
    if (!viewport || !inner) return

    // Measure the natural, unscaled height at full label width.
    inner.style.zoom = '1'
    const natural = inner.getBoundingClientRect().height
    const available = viewport.clientHeight
    if (!natural || !available) return

    // 0.995 absorbs sub-pixel rounding so nothing is ever clipped at the bottom edge.
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, (available / natural) * 0.995))

    // `zoom`, NOT `transform: scale()`. A transform is a paint-time effect: Chrome
    // paginates and rasterizes the print output from the *layout* box, which stays
    // full size, so long receipts got clipped at the label edge in the actual print
    // (verified — the screen render looked fine while the printed page was cut).
    // `zoom` scales real layout, so print output matches what is on screen.
    inner.style.zoom = String(next)
    inner.dataset.scale = String(next)
    setScale(next)
  }, [])

  useLayoutEffect(() => {
    fit()
    // Arabic webfonts change metrics after load — re-fit once they are ready.
    let cancelled = false
    const fonts = (document as any).fonts
    if (fonts?.ready) fonts.ready.then(() => !cancelled && fit())

    const onResize = () => fit()
    window.addEventListener('resize', onResize)
    // Chrome recomputes layout at paper width when the print dialog opens.
    const mq = window.matchMedia('print')
    const onMq = () => requestAnimationFrame(fit)
    mq.addEventListener?.('change', onMq)
    window.addEventListener('beforeprint', onMq)
    window.addEventListener('afterprint', onMq)

    return () => {
      cancelled = true
      window.removeEventListener('resize', onResize)
      mq.removeEventListener?.('change', onMq)
      window.removeEventListener('beforeprint', onMq)
      window.removeEventListener('afterprint', onMq)
    }
  }, [fit])

  return (
    <div className="label-page bg-white text-black relative" data-order={o.order_number}>
      <div ref={viewportRef} className="label-viewport relative h-full w-full overflow-hidden">
        {/* flow-root contains child margins so the measured height is the real height.
            Width stays 100%: under `zoom` a percentage width resolves in the element's
            own scaled units, so it still renders across the full label width. */}
        <div ref={innerRef} className="label-inner flow-root w-full">
          <ReceiptBody o={o} compact />
        </div>
      </div>
      {/* Screen-only indicator so you can see how much the label was scaled */}
      <span className="no-print absolute bottom-1 left-1 text-[9px] font-mono text-gray-400">
        {Math.round(scale * 100)}%
      </span>
    </div>
  )
}
