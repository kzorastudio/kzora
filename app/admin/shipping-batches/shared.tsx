'use client'

import Link from 'next/link'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { Copy, Printer, CheckCircle2, Loader2 } from 'lucide-react'
import {
  buildCourierMessage,
  changeLine,
  formatBatchDate,
  BATCHES_SQL_FILE,
  type ChangedOrder,
} from '@/lib/shippingBatches'

/** Opens the existing print page in this tab (no popup blocker after an await). */
export function openPrint(ids: string[], kind: 'batch' | 'reprint', push: (href: string) => void) {
  if (ids.length === 0) {
    toast.error('لا توجد طلبات للطباعة')
    return
  }
  sessionStorage.setItem('print_order_ids', JSON.stringify(ids))
  sessionStorage.setItem('print_job_kind', kind)
  push('/admin/orders/print')
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to the textarea fallback (older iPhones, http)
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

export function SqlNote() {
  return (
    <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs font-arabic text-amber-900 leading-relaxed">
      حفظ الدفعات و«تغيّر بعد الإرسال» يحتاجان تشغيل ملف <span dir="ltr">{BATCHES_SQL_FILE}</span> مرة واحدة في Supabase.
      طباعة الدفعة تعمل الآن بدونه، لكنها لا تُحفظ في السجل.
    </div>
  )
}

/**
 * «تغيّر بعد الإرسال» for one company: change lines grouped by batch, and the
 * three actions (copy message, print the edited receipts, mark as reported).
 */
export function CompanyChanges({
  company,
  companyName,
  changed,
  onReported,
  push,
}: {
  company: string
  companyName: string
  changed: ChangedOrder[]
  onReported: () => void
  push: (href: string) => void
}) {
  const [reporting, setReporting] = useState(false)
  const message = buildCourierMessage(companyName, changed)

  // Batches in the order they were sent.
  const groups: ChangedOrder[][] = []
  for (const o of changed) {
    const g = groups.find((x) => x[0].batch_id === o.batch_id)
    if (g) g.push(o)
    else groups.push([o])
  }

  // Receipts worth reprinting: still-live orders that were not cancelled.
  const reprintIds = changed
    .filter((o) => o.order_id && !o.changes.some((c) => c.kind === 'cancelled' || c.kind === 'deleted'))
    .map((o) => o.order_id!) 

  async function handleCopy() {
    if (await copyText(message)) toast.success('تم نسخ الرسالة، الصقها على الواتساب')
    else toast.error('تعذر النسخ')
  }

  async function handleReported() {
    if (!confirm(`هل أرسلت الرسالة لـ${companyName.trim()}؟ بعدها تختفي هذه التغييرات من القائمة، وتبقى محفوظة في السجل.`)) return
    setReporting(true)
    try {
      const res = await fetch('/api/admin/shipping-batches/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry_ids: changed.map((o) => o.entry_id), company, message }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'تعذر الحفظ')
      toast.success('تم. أُخفيت التغييرات المبلَّغة')
      onReported()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر الحفظ')
    } finally {
      setReporting(false)
    }
  }

  return (
    <div className="bg-surface-container-lowest rounded-2xl shadow-ambient overflow-hidden">
      <div className="flex flex-col gap-3 px-5 py-4 border-b border-outline-variant/40">
        <h3 className="text-sm font-arabic font-bold text-on-surface">
          {companyName} — {changed.length} {changed.length === 1 ? 'طلب تغيّر' : 'طلبات تغيّرت'}
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={handleCopy} className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-arabic font-bold hover:bg-primary/90 transition">
            <span className="h-5 w-5 rounded-full bg-white/20 text-[11px] font-label flex items-center justify-center">1</span>
            <Copy size={15} /> انسخ الرسالة وأرسلها للشركة
          </button>
          <button
            onClick={handleReported}
            disabled={reporting}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-green-700 text-white text-sm font-arabic font-bold hover:bg-green-800 transition disabled:opacity-60"
          >
            <span className="h-5 w-5 rounded-full bg-white/20 text-[11px] font-label flex items-center justify-center">2</span>
            {reporting ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />} أبلغت الشركة ✓
          </button>
        </div>
        <button
          onClick={() => openPrint(reprintIds, 'reprint', push)}
          disabled={reprintIds.length === 0}
          className="self-start flex items-center gap-1.5 text-xs font-arabic font-bold text-secondary hover:text-on-surface transition disabled:opacity-50"
        >
          <Printer size={13} /> تحتاج إيصالاً جديداً؟ اطبع الإيصالات المعدّلة فقط ({reprintIds.length})
        </button>
      </div>
      <div className="divide-y divide-outline-variant/20">
        {groups.map((list) => (
          <div key={list[0].batch_id} className="px-5 py-3">
            <Link
              href={`/admin/shipping-batches/${list[0].batch_id}`}
              className="text-xs font-arabic font-bold text-secondary hover:text-primary"
            >
              دفعة رقم {list[0].batch_number}، {formatBatchDate(list[0].batch_created_at)}
            </Link>
            <ul className="mt-1.5 flex flex-col gap-1">
              {list.flatMap((o) =>
                o.changes.map((c, i) => (
                  <li key={`${o.entry_id}-${i}`} className="text-sm font-arabic text-on-surface leading-relaxed">
                    {o.order_id ? (
                      <Link href={`/admin/orders/${o.order_id}`} className="hover:underline">
                        {changeLine(o, c)}
                      </Link>
                    ) : (
                      changeLine(o, c)
                    )}
                  </li>
                ))
              )}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}

export const STATUS_AR: Record<string, string> = {
  pending: 'قيد الانتظار',
  confirmed: 'مؤكد',
  shipped: 'تم الشحن',
  delivered: 'تم التسليم',
  cancelled: 'ملغى',
  deleted: 'محذوف',
}
