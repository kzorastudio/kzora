'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Check, Loader2, PackageCheck } from 'lucide-react'

/**
 * «تثبيت الحجز» on a reservation. A reservation made after
 * supabase/add_reservation_stock.sql already took its pieces (`tookStock`), so
 * confirming only means «وصلت القطع، جاهز للإرسال». An older one takes its pieces
 * on confirmation, or earlier with «احجز القطع الآن» (`canTakeNow`).
 */
export default function ConfirmReservationButton({
  orderId,
  tookStock = false,
  canTakeNow = false,
}: {
  orderId: string
  tookStock?: boolean
  canTakeNow?: boolean
}) {
  const router = useRouter()
  const [loading, setLoading] = useState<'confirm' | 'take' | null>(null)
  const [confirming, setConfirming] = useState(false)

  async function call(kind: 'confirm' | 'take') {
    setLoading(kind)
    try {
      const path = kind === 'confirm' ? 'confirm-reservation' : 'take-reservation-stock'
      const res = await fetch(`/api/admin/orders/${orderId}/${path}`, { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'حدث خطأ')
      toast.success(
        kind === 'take' ? 'تم حجز القطع من المخزون'
          : tookStock ? 'تم تثبيت الحجز، الطلب جاهز للإرسال' : 'تم تثبيت الحجز وخصم المخزون'
      )
      setConfirming(false)
      router.refresh()
    } catch (e: any) {
      toast.error(e.message || 'حدث خطأ')
    } finally {
      setLoading(null)
    }
  }

  if (!confirming) {
    return (
      <>
        {canTakeNow && (
          <button
            onClick={() => call('take')}
            disabled={loading !== null}
            title="هذا حجز قديم لم يحجز قطعه بعد"
            className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-arabic font-bold bg-white text-violet-700 border border-violet-300 hover:bg-violet-50 transition disabled:opacity-60"
          >
            {loading === 'take' ? <Loader2 size={14} className="animate-spin" /> : <PackageCheck size={14} />} احجز القطع الآن
          </button>
        )}
        <button
          onClick={() => setConfirming(true)}
          className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-arabic font-bold bg-violet-600 text-white hover:bg-violet-600/90 transition"
        >
          <Check size={14} /> تثبيت الحجز
        </button>
      </>
    )
  }

  return (
    <div className="inline-flex items-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-2.5 py-1.5">
      <span className="text-[11px] font-arabic text-violet-800">
        {tookStock ? 'وصلت القطع؟ يصبح طلباً عادياً جاهزاً للإرسال' : 'تثبيت وخصم المخزون؟'}
      </span>
      <button
        onClick={() => call('confirm')}
        disabled={loading !== null}
        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-arabic font-bold bg-violet-600 text-white hover:bg-violet-600/90 transition disabled:opacity-60"
      >
        {loading === 'confirm' ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} تأكيد
      </button>
      <button
        onClick={() => setConfirming(false)}
        disabled={loading !== null}
        className="rounded-lg px-2.5 py-1 text-[11px] font-arabic font-bold bg-white text-secondary border border-outline-variant/40 hover:bg-surface-container transition disabled:opacity-50"
      >
        إلغاء
      </button>
    </div>
  )
}
