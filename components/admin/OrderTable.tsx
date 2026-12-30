'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ChevronRight, ChevronLeft, Trash2, Copy } from 'lucide-react'
import toast from 'react-hot-toast'
import { ORDER_STATUS_OPTIONS } from '@/lib/constants'
import { formatDate, formatPrice, toArabicNumerals } from '@/lib/utils'
import StatusBadge from './StatusBadge'
import DeleteOrderModal from './DeleteOrderModal'
import { cn } from '@/lib/utils'
import type { Order, OrderStatus } from '@/types'
import { useSession } from 'next-auth/react'
import { isOwnOrdersOnly } from '@/lib/permissions'
import { loadShippingNames, resolveShippingName, useShippingNames } from '@/lib/shippingNames'
import { isPickupOrder } from '@/lib/pickup'
import { copyDiscountLine, copyNotesLine } from '@/lib/orderCopyLines'

const SHIPPING_DISPLAY: Record<string, string> = {
  karam:   'كرم',
  qadmous: 'قدموس',
  masarat: 'مسارات',
  delivery: 'توصيل عادي (حلب)',
  pickup:   'استلام من المكتب (حلب)',
  shipping: 'شحن شركات',
}

/** Sent to the shipping company, label not printed yet: orange until the print is confirmed. */
const isTransferred = (o: Order) => !!o.transferred_at && !o.printed && (o.status === 'pending' || o.status === 'confirmed')

interface OrderTableProps {
  orders: Order[]
  onStatusChange: (id: string, status: OrderStatus) => void
  onDeleteOrder: (id: string, restoreStock: boolean) => void
  page: number
  totalPages: number
  onPageChange: (page: number) => void
  loading?: boolean
  /** Enable multi-select checkboxes (for bulk printing) */
  selectable?: boolean
  selectedIds?: Set<string>
  onToggleSelect?: (id: string) => void
}

export default function OrderTable({
  orders,
  onStatusChange,
  onDeleteOrder,
  page,
  totalPages,
  onPageChange,
  loading = false,
  selectable = false,
  selectedIds,
  onToggleSelect,
}: OrderTableProps) {
  const router = useRouter()
  const { data: session } = useSession()
  // Own-orders-only tiers never see money figures in the list.
  const isEmployee = isOwnOrdersOnly(session?.user?.role)
  const [pendingDelete, setPendingDelete] = useState<{ id: string; orderNumber: string; isReservation: boolean; reservationTookStock: boolean } | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)
  const shippingNames = useShippingNames()
  const shippingName = (slug: string | null | undefined, names = shippingNames) =>
    names?.[slug || ''] || SHIPPING_DISPLAY[slug || ''] || resolveShippingName(slug, names)

  function handleRowClick(id: string) {
    router.push(`/admin/orders/${id}`)
  }

  function handleStatusChange(e: React.ChangeEvent<HTMLSelectElement>, orderId: string) {
    e.stopPropagation()
    onStatusChange(orderId, e.target.value as OrderStatus)
  }

  function openDeleteModal(e: React.MouseEvent, order: Order) {
    e.stopPropagation()
    setPendingDelete({ id: order.id, orderNumber: order.order_number, isReservation: !!order.is_reservation, reservationTookStock: !!(order as any).reservation_stock_taken })
  }

  async function handleCopyOrder(e: React.MouseEvent, order: Order) {
    e.stopPropagation()
    const isAleppo = order.delivery_type === 'delivery'
    const cur = order.currency_used === 'USD' ? 'USD' : 'SYP'
    const pick = (syp: number, usd: number) => (cur === 'USD' ? usd : syp)
    const shippingLabel = isPickupOrder(order)
      ? SHIPPING_DISPLAY.pickup
      : isAleppo
      ? 'توصيل عادي (حلب)'
      : shippingName(order.shipping_company, shippingNames ?? await loadShippingNames())
    const pMethod = order.payment_method === 'sham_cash' ? 'شام كاش' : 'الدفع عند الاستلام'

    const statusLabel = ORDER_STATUS_OPTIONS.find((o) => o.id === order.status)?.label ?? order.status

    const lines: (string | null)[] = [
      `رقم الطلب: ${order.order_number}`,
      `الاسم: ${order.customer_full_name}`,
      `الهاتف: ${order.customer_phone}`,
      `المحافظة: ${order.customer_governorate}`,
      order.center_name ? `المنطقة/المركز: ${order.center_name}` : null,
      // Aleppo orders carry a real street address; shipping orders to other
      // governorates only use the center, so skip the duplicated العنوان line.
      isAleppo && order.customer_address ? `العنوان: ${order.customer_address}` : null,
      `الشحن: ${shippingLabel}`,
      `طريقة الدفع: ${pMethod}`,
    ]

    const items = (((order as any).items ?? []) as { product_name: string; color: string | null; size: number | null; quantity: number; unit_price_syp: number; unit_price_usd: number }[])

    if (items.length) {
      lines.push('المنتجات:')
      items.forEach((it, i) => {
        // RLM (\u200F) forces the line right-to-left so the number stays on
        // the right even when the product name is in English/Latin letters.
        lines.push(`\u200F${toArabicNumerals(i + 1)}. ${it.product_name}`)
        const details: string[] = []
        if (it.color) details.push(`اللون: ${it.color}`)
        if (it.size != null) details.push(`النمرة: ${it.size}`)
        if (details.length) lines.push(`   ${details.join(' - ')}`)
        if (!isEmployee) {
          const unit = pick(it.unit_price_syp, it.unit_price_usd)
          const lineTotal = unit * it.quantity
          lines.push(
            it.quantity > 1
              ? `   الكمية: ${it.quantity} × ${formatPrice(unit, cur)} = ${formatPrice(lineTotal, cur)}`
              : `   الكمية: ${it.quantity} × ${formatPrice(unit, cur)}`
          )
        } else {
          lines.push(`   الكمية: ${it.quantity}`)
        }
      })
    }

    if (!isEmployee) {
      lines.push(copyDiscountLine(pick(order.discount_amount_syp, order.discount_amount_usd), cur))
      if (isAleppo) {
        // Aleppo: keep the original simple format (total includes delivery).
        const totalStr = formatPrice(pick(order.total_syp, order.total_usd), cur)
        lines.push(`الإجمالي: ${totalStr}`)
      } else {
        // Other governorates: show the total WITHOUT the shipping fee.
        const shippingFee = order.shipping_fee_determined ? 0 : pick(order.shipping_fee_syp, order.shipping_fee_usd)
        const totalWithoutShipping = pick(order.total_syp, order.total_usd) - shippingFee
        lines.push(`الإجمالي بدون الشحن: ${formatPrice(totalWithoutShipping, cur)}`)
      }
      if (order.payment_method === 'sham_cash') lines.push('مدفوع مسبقاً (شام كاش) — المطلوب تحصيله: 0')
    }

    lines.push(copyNotesLine(order.notes))
    lines.push(`الحالة: ${statusLabel}`)
    lines.push(`التاريخ: ${formatDate(order.created_at)}`)

    const text = lines.filter(Boolean).join('\n')
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const textArea = document.createElement('textarea')
        textArea.value = text
        textArea.style.position = 'fixed'
        document.body.appendChild(textArea)
        textArea.focus()
        textArea.select()
        document.execCommand('copy')
        document.body.removeChild(textArea)
      }
      toast.success('تم نسخ تفاصيل الطلب')
    } catch {
      toast.error('تعذر النسخ')
    }
  }

  async function handleMarkReturned() {
    if (!pendingDelete) return
    setDeleteLoading(true)
    await onStatusChange(pendingDelete.id, 'cancelled')
    setDeleteLoading(false)
    setPendingDelete(null)
  }

  async function handleDeleteAndRestore() {
    if (!pendingDelete) return
    setDeleteLoading(true)
    await onDeleteOrder(pendingDelete.id, true)
    setDeleteLoading(false)
    setPendingDelete(null)
  }

  async function handleDeleteOnly() {
    if (!pendingDelete) return
    setDeleteLoading(true)
    await onDeleteOrder(pendingDelete.id, false)
    setDeleteLoading(false)
    setPendingDelete(null)
  }

  const Pagination = () => totalPages > 1 ? (
    <div className="flex items-center justify-between px-1">
      <span className="text-sm font-arabic text-secondary">صفحة {page} من {totalPages}</span>
      <div className="flex items-center gap-1">
        <button
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          className={cn('h-8 w-8 flex items-center justify-center rounded-xl text-sm transition-colors', page <= 1 ? 'text-secondary/40 cursor-not-allowed' : 'text-on-surface hover:bg-surface-container')}
        >
          <ChevronRight size={16} />
        </button>
        {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
          let p = i + 1
          if (totalPages > 5) {
            if (page <= 3) p = i + 1
            else if (page >= totalPages - 2) p = totalPages - 4 + i
            else p = page - 2 + i
          }
          return (
            <button key={p} onClick={() => onPageChange(p)}
              className={cn('h-8 w-8 flex items-center justify-center rounded-xl text-sm font-label transition-colors', p === page ? 'bg-primary text-white font-semibold' : 'text-on-surface hover:bg-surface-container')}
            >{p}</button>
          )
        })}
        <button
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages}
          className={cn('h-8 w-8 flex items-center justify-center rounded-xl text-sm transition-colors', page >= totalPages ? 'text-secondary/40 cursor-not-allowed' : 'text-on-surface hover:bg-surface-container')}
        >
          <ChevronLeft size={16} />
        </button>
      </div>
    </div>
  ) : null

  return (
    <div dir="rtl" className="flex flex-col gap-4">

      {/* Delete confirmation modal */}
      {pendingDelete && (
        <DeleteOrderModal
          orderNumber={pendingDelete.orderNumber}
          isReservation={pendingDelete.isReservation}
          reservationTookStock={pendingDelete.reservationTookStock}
          loading={deleteLoading}
          onClose={() => { if (!deleteLoading) setPendingDelete(null) }}
          onMarkReturned={handleMarkReturned}
          onDeleteAndRestore={handleDeleteAndRestore}
          onDeleteOnly={handleDeleteOnly}
        />
      )}

      {/* ── MOBILE CARDS ── */}
      <div className="flex flex-col gap-3 md:hidden">
        {loading ? (
          Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="bg-surface-container-lowest rounded-2xl p-4 shadow-ambient animate-pulse h-24" />
          ))
        ) : orders.length === 0 ? (
          <div className="bg-surface-container-lowest rounded-2xl p-10 text-center text-sm font-arabic text-secondary shadow-ambient">
            لا توجد طلبات
          </div>
        ) : orders.map((order) => (
          <div
            key={order.id}
            onClick={() => handleRowClick(order.id)}
            className="bg-surface-container-lowest rounded-2xl p-4 shadow-ambient border border-outline-variant/20 cursor-pointer active:bg-surface-container transition-colors"
          >
            {/* Row 1: order number + status */}
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                {selectable && (
                  <span onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedIds?.has(order.id) ?? false}
                      onChange={() => onToggleSelect?.(order.id)}
                      className="h-4 w-4 accent-primary cursor-pointer"
                    />
                  </span>
                )}
                <span className="text-sm font-label font-bold text-primary">{order.order_number}</span>
                {order.printed && <span className="text-[9px] font-arabic bg-green-100 text-green-700 px-1.5 py-0.5 rounded-full">🖨️</span>}
                {isTransferred(order) && <span className="text-[9px] font-arabic bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded-full">🚚 محوّل</span>}
                {order.is_reservation && <span className="text-[9px] font-arabic bg-violet-100 text-violet-700 px-1.5 py-0.5 rounded-full">🔖 حجز</span>}
              </div>
              <StatusBadge status={order.status} />
            </div>
            {/* Row 2: customer */}
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-arabic font-semibold text-on-surface">{order.customer_full_name}</span>
              <span className="text-xs font-label text-secondary" dir="ltr">{order.customer_phone}</span>
            </div>
            {/* Row 3: total + governorate + date */}
            <div className="flex items-center justify-between text-xs text-secondary font-arabic mt-1">
              {!isEmployee && (
                <span className="font-label font-semibold text-on-surface text-sm">
                  {order.currency_used === 'USD' ? formatPrice(order.total_usd, 'USD') : formatPrice(order.total_syp, 'SYP')}
                </span>
              )}
              <span>{order.customer_governorate}</span>
              <div className="flex items-center gap-1">
                <div className="flex items-center gap-1.5 bg-surface-container-high px-2 py-0.5 rounded-lg border border-outline-variant/30 text-[10px] font-arabic font-bold text-on-surface-variant">
                  <span>{order.payment_method === 'sham_cash' ? '📱 شام كاش' : '💵 عند الاستلام'}</span>
                </div>
                <div className={cn(
                  "flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-arabic font-bold",
                  !order.creator 
                    ? "bg-blue-50 text-blue-700 border-blue-200/60" 
                    : order.creator.role === 'super_admin'
                      ? "bg-amber-50 text-amber-700 border-amber-200/60"
                      : "bg-purple-50 text-purple-700 border-purple-200/60"
                )}>
                  <span>
                    {!order.creator 
                      ? '🌐 المتجر' 
                      : order.creator.role === 'super_admin'
                        ? `👑 الأدمن (${order.creator.name})`
                        : `👤 الموظف (${order.creator.name})`}
                  </span>
                </div>
              </div>
              <span>{formatDate(order.created_at)}</span>
            </div>
            {/* Row 4: status change + copy + delete */}
            <div className="mt-3 pt-3 border-t border-outline-variant/20 flex gap-2" onClick={(e) => e.stopPropagation()}>
              <select
                value={order.status}
                onChange={(e) => handleStatusChange(e, order.id)}
                className="flex-1 text-sm font-arabic bg-surface-container rounded-xl border border-outline-variant/50 px-3 py-2 text-on-surface focus:outline-none focus:border-primary/60 cursor-pointer transition"
              >
                {ORDER_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                ))}
              </select>

              <button
                onClick={(e) => handleCopyOrder(e, order)}
                className="h-10 w-10 flex items-center justify-center rounded-xl bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                title="نسخ تفاصيل الطلب"
              >
                <Copy size={18} />
              </button>

              <button
                onClick={(e) => openDeleteModal(e, order)}
                className="h-10 w-10 flex items-center justify-center rounded-xl bg-error-container/30 text-error hover:bg-error-container/50 transition-colors"
                title="حذف الطلب"
              >
                <Trash2 size={18} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* ── DESKTOP TABLE ── */}
      <div className="hidden md:block bg-surface-container-lowest rounded-2xl shadow-ambient overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead>
              <tr className="border-b border-outline-variant/40">
                {selectable && <th className="px-3 py-3 w-10"></th>}
                {['رقم الطلب','العميل','المحافظة','الإجمالي','الدفع','المصدر','شركة الشحن','الحالة','التاريخ','الإجراءات'].map((col) => (
                  <th key={col} className="px-4 py-3 text-right text-xs font-arabic font-semibold text-secondary uppercase tracking-wide whitespace-nowrap">{col}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i} className="border-b border-outline-variant/20 last:border-0">
                    {Array.from({ length: selectable ? 11 : 10 }).map((__, j) => (
                      <td key={j} className="px-4 py-3"><div className="h-4 rounded bg-surface-container-high animate-pulse w-3/4" /></td>
                    ))}
                  </tr>
                ))
              ) : orders.length === 0 ? (
                <tr><td colSpan={selectable ? 11 : 10} className="px-4 py-16 text-center text-sm font-arabic text-secondary">لا توجد طلبات</td></tr>
              ) : (
                orders.map((order) => (
                  <tr key={order.id} onClick={() => handleRowClick(order.id)}
                    className="border-b border-outline-variant/20 last:border-0 cursor-pointer transition-colors hover:bg-surface-container-low/30"
                  >
                    {selectable && (
                      <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedIds?.has(order.id) ?? false}
                          onChange={() => onToggleSelect?.(order.id)}
                          className="h-4 w-4 accent-primary cursor-pointer"
                        />
                      </td>
                    )}
                    <td className="px-4 py-3 text-sm font-label font-semibold text-primary whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        {order.order_number}
                        {order.printed && <span className="text-[9px] font-arabic bg-green-100 text-green-700 px-1.5 py-0.5 rounded-full">🖨️ مطبوع</span>}
                        {isTransferred(order) && <span className="text-[9px] font-arabic bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded-full">🚚 محوّل للشحن</span>}
                        {order.is_reservation && <span className="text-[9px] font-arabic bg-violet-100 text-violet-700 px-1.5 py-0.5 rounded-full">🔖 حجز</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col">
                        <span className="text-sm font-arabic font-medium text-on-surface leading-tight">{order.customer_full_name}</span>
                        <span className="text-xs font-label text-secondary mt-0.5" dir="ltr">{order.customer_phone}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm font-arabic text-on-surface whitespace-nowrap">{order.customer_governorate}</td>
                    <td className="px-4 py-3 text-sm font-label font-semibold text-on-surface whitespace-nowrap">
                      {!isEmployee ? (order.currency_used === 'USD' ? formatPrice(order.total_usd, 'USD') : formatPrice(order.total_syp, 'SYP')) : '---'}
                    </td>
                    <td className="px-4 py-3 text-sm font-arabic text-on-surface whitespace-nowrap">
                      <span className={cn(
                        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold",
                        order.payment_method === 'sham_cash' 
                          ? "bg-amber-100 text-amber-800 border border-amber-200" 
                          : "bg-emerald-100 text-emerald-800 border border-emerald-200"
                      )}>
                        {order.payment_method === 'sham_cash' ? '📱 شام كاش' : '💵 عند الاستلام'}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={cn(
                        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold",
                        !order.creator 
                          ? "bg-blue-100 text-blue-800 border border-blue-200" 
                          : order.creator.role === 'super_admin'
                            ? "bg-amber-100 text-amber-800 border border-amber-200"
                            : "bg-purple-100 text-purple-800 border border-purple-200"
                      )}>
                        {!order.creator 
                          ? '🌐 المتجر' 
                          : order.creator.role === 'super_admin'
                            ? `👑 الأدمن (${order.creator.name})`
                            : `👤 الموظف (${order.creator.name})`}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm font-arabic text-on-surface-variant whitespace-nowrap">
                      {isPickupOrder(order)
                        ? '📍 استلام من المكتب (حلب)'
                        : order.delivery_type === 'delivery'
                        ? '🚀 توصيل عادي (حلب)'
                        : shippingName(order.shipping_company)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap"><StatusBadge status={order.status} /></td>
                    <td className="px-4 py-3 text-sm font-arabic text-secondary whitespace-nowrap">{formatDate(order.created_at)}</td>
                    <td className="px-4 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center gap-2">
                        <select value={order.status} onChange={(e) => handleStatusChange(e, order.id)}
                          className="text-xs font-arabic bg-surface-container rounded-lg border border-outline-variant/50 px-2 py-1.5 text-on-surface focus:outline-none cursor-pointer transition flex-1 min-w-[100px]"
                        >
                          {ORDER_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>{opt.label}</option>
                          ))}
                        </select>
                        <button
                          onClick={(e) => handleCopyOrder(e, order)}
                          className="p-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                          title="نسخ تفاصيل الطلب"
                        >
                          <Copy size={14} />
                        </button>
                        <button
                          onClick={(e) => openDeleteModal(e, order)}
                          className="p-1.5 rounded-lg bg-error-container/20 text-error hover:bg-error-container/40 transition-colors"
                          title="حذف الطلب"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Pagination />
    </div>
  )
}
