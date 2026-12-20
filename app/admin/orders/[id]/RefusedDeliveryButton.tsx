'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Ban, Loader2 } from 'lucide-react'

/**
 * «رفض الاستلام»: flags the customer's phone (next order must be prepaid with
 * Sham Cash), then cancels the order through the normal status route, which
 * restores stock and reverts loyalty exactly like any other cancellation.
 */
export function RefusedDeliveryButton({ orderId, alreadyCancelled }: { orderId: string; alreadyCancelled: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function handle() {
    const msg = alreadyCancelled
      ? 'وضع علامة «رفض الاستلام» على رقم هذا الزبون؟ طلبه القادم سيكون بالدفع المسبق (شام كاش) فقط.'
      : 'إلغاء هذا الطلب ووضع علامة «رفض الاستلام» على رقم الزبون؟ طلبه القادم سيكون بالدفع المسبق (شام كاش) فقط.'
    if (!confirm(msg)) return
    setBusy(true)
    try {
      const flag = await fetch('/api/admin/customer-flags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: orderId }),
      })
      const fd = await flag.json().catch(() => ({}))
      if (!flag.ok) throw new Error(fd.error || 'تعذر وضع العلامة')

      if (!alreadyCancelled) {
        const res = await fetch(`/api/orders/${orderId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'cancelled' }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          throw new Error(`وُضعت العلامة، لكن تعذر إلغاء الطلب: ${err.error ?? 'خطأ'}`)
        }
      }
      toast.success(alreadyCancelled ? 'وُضعت العلامة على رقم الزبون' : 'أُلغي الطلب ووُضعت العلامة على رقم الزبون')
      router.refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'حدث خطأ')
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      onClick={handle}
      disabled={busy}
      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-container text-xs font-arabic font-bold text-error hover:bg-error-container/20 transition disabled:opacity-60"
    >
      {busy ? <Loader2 size={14} className="animate-spin" /> : <Ban size={14} />} رفض الاستلام
    </button>
  )
}

/** Removes the flag from the phone (store owner). */
export function RemoveFlagButton({ phone }: { phone: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function handle() {
    if (!confirm('إزالة علامة «رفض الاستلام»؟ سيعود الزبون قادراً على الدفع عند الاستلام.')) return
    setBusy(true)
    try {
      const res = await fetch(`/api/admin/customer-flags?phone=${encodeURIComponent(phone)}`, { method: 'DELETE' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'تعذر إزالة العلامة')
      toast.success('أُزيلت العلامة')
      router.refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'حدث خطأ')
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      onClick={handle}
      disabled={busy}
      className="shrink-0 px-3 py-1.5 rounded-lg bg-white border border-red-200 text-xs font-arabic font-bold text-red-700 hover:bg-red-100 transition disabled:opacity-60"
    >
      {busy ? 'جاري الإزالة...' : 'إزالة العلامة'}
    </button>
  )
}
