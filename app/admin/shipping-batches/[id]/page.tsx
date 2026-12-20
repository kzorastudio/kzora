'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { ArrowRight, Loader2, Printer } from 'lucide-react'
import AdminHeader from '@/components/admin/AdminHeader'
import { formatAmount, formatBatchDate, type ChangedOrder } from '@/lib/shippingBatches'
import { CompanyChanges, SqlNote, STATUS_AR, openPrint } from '../shared'

interface BatchDetail {
  ready: boolean
  batch?: {
    id: string
    shipping_company: string
    batch_number: number
    order_count: number
    include_unconfirmed: boolean
    printed_by_name: string | null
    created_at: string
  }
  companyName?: string | null
  changed?: ChangedOrder[]
  orders?: {
    entry_id: string
    order_id: string | null
    order_number: string
    customer_full_name: string
    governorate: string
    amount_to_collect: number
    currency_used: string
    pieces: number
    status_now: string
    reported_at: string | null
  }[]
}

export default function ShippingBatchPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const [data, setData] = useState<BatchDetail | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/shipping-batches/${id}?t=${Date.now()}`, { cache: 'no-store' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'تعذر تحميل الدفعة')
      setData(d)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر تحميل الدفعة')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { load() }, [load])

  const b = data?.batch
  const name = (data?.companyName || b?.shipping_company || '').trim()
  const changedIds = new Set((data?.changed ?? []).map((c) => c.entry_id))

  return (
    <div className="flex flex-col min-h-screen" dir="rtl">
      <AdminHeader />
      <div className="flex-1 p-4 md:p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/admin/shipping-batches"
            className="h-9 w-9 flex items-center justify-center rounded-xl bg-surface-container text-on-surface-variant hover:bg-surface-container-high transition-colors"
            title="رجوع لدفعات الشحن"
          >
            <ArrowRight size={18} />
          </Link>
          <div className="flex-1 min-w-[180px]">
            <h1 className="text-lg font-arabic font-semibold text-on-surface">
              {b ? `دفعة ${name} رقم ${b.batch_number}` : 'الدفعة'}
            </h1>
            {b && (
              <p className="text-xs font-arabic text-secondary mt-0.5">
                {formatBatchDate(b.created_at)}، {b.order_count} طلب
                {b.printed_by_name ? `، طبعها ${b.printed_by_name}` : ''}
                {b.include_unconfirmed ? '، فيها طلبات غير مؤكدة' : ''}
              </p>
            )}
          </div>
          {data?.orders && (
            <button
              onClick={() => openPrint(data.orders!.map((o) => o.order_id).filter((x): x is string => !!x), 'reprint', router.push)}
              className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-white text-sm font-arabic font-bold hover:bg-primary/90 transition"
            >
              <Printer size={16} /> إعادة طباعة الدفعة
            </button>
          )}
        </div>

        {loading && !data && (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="animate-spin text-primary" size={28} />
          </div>
        )}
        {data && !data.ready && <SqlNote />}

        {b && (data?.changed?.length ?? 0) > 0 && (
          <CompanyChanges
            company={b.shipping_company}
            companyName={name}
            changed={data!.changed!}
            onReported={load}
            push={router.push}
          />
        )}

        {data?.orders && (
          <p className="text-[11px] font-arabic text-secondary leading-relaxed -mb-2">
            طلبات هذه الدفعة كما طُبعت وأُرسلت. «المبلغ عند الطباعة» هو ما كتب على الإيصال، و«الحالة الآن» تبيّن ما حدث لكل طلب بعدها.
            الطلب المكتوب بجانبه <b className="text-red-700">تغيّر</b> عُدّل أو أُلغي بعد الإرسال، فيجب إبلاغ الشركة به.
          </p>
        )}

        {data?.orders && (
          <div className="bg-surface-container-lowest rounded-2xl shadow-ambient overflow-x-auto">
            <table className="w-full text-sm font-arabic">
              <thead>
                <tr className="text-xs text-secondary border-b border-outline-variant/40">
                  <th className="text-right font-medium px-4 py-3">الإيصال</th>
                  <th className="text-right font-medium px-4 py-3">الزبون</th>
                  <th className="text-right font-medium px-4 py-3">المحافظة</th>
                  <th className="text-right font-medium px-4 py-3">القطع</th>
                  <th className="text-right font-medium px-4 py-3">المبلغ عند الطباعة</th>
                  <th className="text-right font-medium px-4 py-3">الحالة الآن</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/20">
                {data.orders.map((o) => (
                  <tr key={o.entry_id} className={changedIds.has(o.entry_id) ? 'bg-red-50/60' : ''}>
                    <td className="px-4 py-2.5 whitespace-nowrap" dir="ltr">
                      {o.order_id ? (
                        <Link href={`/admin/orders/${o.order_id}`} className="hover:underline">{o.order_number}</Link>
                      ) : o.order_number}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{o.customer_full_name}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{o.governorate}</td>
                    <td className="px-4 py-2.5">{o.pieces}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{formatAmount(o.amount_to_collect, o.currency_used)}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {STATUS_AR[o.status_now] ?? o.status_now}
                      {changedIds.has(o.entry_id) && <span className="text-red-700 font-bold"> • تغيّر</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
