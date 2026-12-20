'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Printer, Loader2, RefreshCw, History, Info, ChevronDown } from 'lucide-react'
import AdminHeader from '@/components/admin/AdminHeader'
import { READY_MODES, READY_MODE_SQL_FILE, type ChangedOrder, type ReadyMode } from '@/lib/shippingBatches'
import { CompanyChanges, SqlNote, openPrint } from './shared'

interface CompanyCard {
  slug: string
  name: string
  ready: number
  unconfirmed: number
  changed: number
}

interface HistoryRow {
  id: string
  shipping_company: string
  batch_number: number
  order_count: number
  include_unconfirmed: boolean
  source: string
  printed_by_name: string | null
  created_at: string
  unreported: number | null
}

interface Overview {
  ready: boolean
  windowDays: number
  companies: CompanyCard[]
  changed: ChangedOrder[]
  history: HistoryRow[]
  readyMode: ReadyMode
  readyModeSettable: boolean
  canSetReadyMode: boolean
}

/** «18/12، 2:04 ص» — compact enough for the history table on a laptop or phone. */
function shortDate(iso: string): string {
  const d = new Date(iso)
  const day = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', timeZone: 'Asia/Damascus' })
  const time = d.toLocaleTimeString('ar-SY-u-nu-latn', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Damascus' })
  return `${day}، ${time}`
}

export default function ShippingBatchesPage() {
  const router = useRouter()
  const [data, setData] = useState<Overview | null>(null)
  const [loading, setLoading] = useState(true)
  const [withUnconfirmed, setWithUnconfirmed] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/shipping-batches?t=${Date.now()}`, { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setData(await res.json())
    } catch {
      toast.error('تعذر تحميل دفعات الشحن')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const nameOf = (slug: string) => data?.companies.find((c) => c.slug === slug)?.name ?? slug

  async function printBatch(c: CompanyCard) {
    const include = !!withUnconfirmed[c.slug]
    setBusy(c.slug)
    try {
      const res = await fetch(
        `/api/admin/shipping-batches/ready?company=${encodeURIComponent(c.slug)}${include ? '&include_unconfirmed=1' : ''}&t=${Date.now()}`,
        { cache: 'no-store' }
      )
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'تعذر جلب الطلبات')
      if (!d.ids?.length) {
        toast('لا توجد طلبات جاهزة لهذه الشركة', { icon: 'ℹ️' })
        return
      }
      openPrint(d.ids, 'batch', router.push)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر جلب الطلبات')
    } finally {
      setBusy(null)
    }
  }

  async function reprintBatch(id: string) {
    setBusy(id)
    try {
      const res = await fetch(`/api/admin/shipping-batches/${id}?t=${Date.now()}`, { cache: 'no-store' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'تعذر تحميل الدفعة')
      const ids = (d.orders ?? []).map((o: { order_id: string | null }) => o.order_id).filter(Boolean)
      openPrint(ids, 'reprint', router.push)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر تحميل الدفعة')
    } finally {
      setBusy(null)
    }
  }

  // Changes grouped per company, in card order.
  const changedByCompany = (data?.companies ?? [])
    .map((c) => ({ company: c, list: (data?.changed ?? []).filter((x) => x.shipping_company === c.slug) }))
    .filter((g) => g.list.length > 0)

  return (
    <div className="flex flex-col min-h-screen" dir="rtl">
      <AdminHeader />

      <div className="flex-1 p-4 md:p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-arabic font-semibold text-on-surface">دفعات الشحن</h1>
            <p className="text-xs font-arabic text-secondary mt-0.5">
              اطبع كل الطلبات الجاهزة لشركة بضغطة واحدة، وتابع ما تغيّر بعد إرسالها.
            </p>
          </div>
          <button
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surface-container text-sm font-arabic text-on-surface hover:bg-surface-container-high transition disabled:opacity-60"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> تحديث
          </button>
        </div>

        <Guide />

        {data && <ReadyModeCard data={data} onSaved={load} />}

        {data && !data.ready && <SqlNote />}

        {!data && loading && (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="animate-spin text-primary" size={28} />
          </div>
        )}

        {/* Company cards */}
        {data && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {data.companies.map((c) => {
              const include = !!withUnconfirmed[c.slug]
              const count = c.ready + (include ? c.unconfirmed : 0)
              return (
                <div key={c.slug} className="bg-surface-container-lowest rounded-2xl shadow-ambient p-5 flex flex-col gap-3">
                  <h2 className="text-base font-arabic font-bold text-on-surface">{c.name}</h2>
                  <div className="flex flex-col gap-1.5 text-sm font-arabic">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-on-surface">
                        <span className="h-2.5 w-2.5 rounded-full bg-green-600" /> جاهز للإرسال
                      </span>
                      <span className="font-bold text-on-surface">{c.ready}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-on-surface">
                        <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> غير مؤكد
                      </span>
                      <span className="font-bold text-on-surface">{c.unconfirmed}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-on-surface">
                        <span className="h-2.5 w-2.5 rounded-full bg-red-600" /> تغيّر بعد الإرسال
                      </span>
                      {c.changed > 0 ? (
                        <a href={`#changes-${c.slug}`} className="font-bold text-red-700 underline">{c.changed}</a>
                      ) : (
                        <span className="font-bold text-on-surface">{data.ready ? 0 : '—'}</span>
                      )}
                    </div>
                  </div>

                  {data.readyMode !== 'all' && (
                  <label className="flex items-center gap-2 text-xs font-arabic text-secondary cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={include}
                      onChange={(e) => setWithUnconfirmed((p) => ({ ...p, [c.slug]: e.target.checked }))}
                      className="w-4 h-4 accent-primary"
                    />
                    ضمّ غير المؤكدة أيضاً
                  </label>
                  )}

                  <button
                    onClick={() => printBatch(c)}
                    disabled={count === 0 || busy !== null}
                    className="mt-auto flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-arabic font-bold hover:bg-primary/90 transition disabled:opacity-50"
                  >
                    {busy === c.slug ? <Loader2 size={16} className="animate-spin" /> : <Printer size={16} />}
                    طباعة دفعة {c.name.trim()} ({count})
                  </button>
                </div>
              )
            })}
          </div>
        )}
        {data && (
          <Hint>
            <b className="text-on-surface">جاهز للإرسال</b> = {READY_TEXT[data.readyMode]}{' '}
            {data.readyMode !== 'all' && (
              <><b className="text-on-surface">غير مؤكد</b> = {data.readyMode === 'staff' ? 'طلبات الموقع' : 'الطلبات'} التي ما زالت «قيد الانتظار»، لا تُطبع إلا إذا اخترت «ضمّ غير المؤكدة أيضاً».{' '}</>
            )}
            <b className="text-on-surface">تغيّر بعد الإرسال</b> = طلبات عدّلتها أو ألغيتها بعد أن طُبعت وذهبت للشركة.
          </Hint>
        )}

        {/* Changed after sending */}
        {data?.ready && (
          <section className="flex flex-col gap-3">
            <div>
              <h2 className="text-base font-arabic font-bold text-on-surface">تغيّر بعد الإرسال</h2>
              <Hint className="mt-0.5">
                طلبات تغيّر مبلغها أو قطعها أو عنوانها أو شركتها، أو أُلغيت، بعد أن أُرسلت للشركة. اضغط «نسخ رسالة لموظف الشحن» والصقها على واتساب الشركة،
                واطبع الإيصالات المعدّلة إذا لزم، ثم اضغط «تم إبلاغ الشركة ✓» لتختفي من هنا.
              </Hint>
            </div>
            {changedByCompany.length === 0 ? (
              <p className="text-sm font-arabic text-secondary bg-surface-container-lowest rounded-2xl shadow-ambient p-5">
                لا توجد تغييرات لم تُبلَّغ في دفعات آخر {data.windowDays} يوماً.
              </p>
            ) : (
              changedByCompany.map(({ company, list }) => (
                <div key={company.slug} id={`changes-${company.slug}`}>
                  <CompanyChanges
                    company={company.slug}
                    companyName={company.name}
                    changed={list}
                    onReported={load}
                    push={router.push}
                  />
                </div>
              ))
            )}
          </section>
        )}

        {/* History */}
        {data?.ready && (
          <section className="flex flex-col gap-3">
            <h2 className="flex items-center gap-2 text-base font-arabic font-bold text-on-surface">
              <History size={17} className="text-secondary" /> سجل الدفعات
            </h2>
            <Hint className="-mt-2">
              كل طباعة مؤكدة تُحفظ هنا كدفعة مرقّمة لكل شركة. «فتح» يعرض طلبات الدفعة وحالتها الآن، و«طباعة» يعيد طباعة إيصالاتها كما هي.
            </Hint>
            {data.history.length === 0 ? (
              <p className="text-sm font-arabic text-secondary bg-surface-container-lowest rounded-2xl shadow-ambient p-5">
                لا توجد دفعات بعد. أول طباعة تُحفظ هنا.
              </p>
            ) : (
              <div className="bg-surface-container-lowest rounded-2xl shadow-ambient overflow-x-auto">
                <table className="w-full text-sm font-arabic">
                  <thead>
                    <tr className="text-xs text-secondary border-b border-outline-variant/40">
                      <th className="text-right font-medium px-4 py-3">التاريخ</th>
                      <th className="text-right font-medium px-4 py-3">الشركة</th>
                      <th className="text-right font-medium px-4 py-3">الدفعة</th>
                      <th className="text-right font-medium px-4 py-3">الطلبات</th>
                      <th className="text-right font-medium px-4 py-3">تغييرات لم تُبلَّغ</th>
                      <th className="text-right font-medium px-4 py-3 hidden md:table-cell">طبعها</th>
                      <th className="px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/20">
                    {data.history.map((b) => (
                      <tr key={b.id} className="text-on-surface">
                        <td className="px-4 py-3 whitespace-nowrap">{shortDate(b.created_at)}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{nameOf(b.shipping_company)}</td>
                        <td className="px-4 py-3">
                          <span className="whitespace-nowrap">رقم {b.batch_number}</span>
                          {b.source === 'selection' && <span className="block text-[11px] text-secondary">طلبات محددة</span>}
                        </td>
                        <td className="px-4 py-3">{b.order_count}</td>
                        <td className="px-4 py-3">
                          {b.unreported == null ? (
                            <span className="text-secondary">—</span>
                          ) : b.unreported > 0 ? (
                            <span className="inline-block rounded-lg px-2 py-0.5 text-xs font-bold bg-red-50 text-red-700 border border-red-200">
                              {b.unreported}
                            </span>
                          ) : (
                            <span className="text-secondary">لا يوجد</span>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-secondary hidden md:table-cell">{b.printed_by_name || '—'}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 justify-end">
                            <Link href={`/admin/shipping-batches/${b.id}`} className="px-3 py-1.5 rounded-lg bg-surface-container text-xs font-bold hover:bg-surface-container-high transition">
                              فتح
                            </Link>
                            <button
                              onClick={() => reprintBatch(b.id)}
                              disabled={busy !== null}
                              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface-container text-xs font-bold hover:bg-surface-container-high transition disabled:opacity-50"
                            >
                              {busy === b.id ? <Loader2 size={12} className="animate-spin" /> : <Printer size={12} />} طباعة
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}

function Hint({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <p className={`text-[11px] font-arabic text-secondary leading-relaxed ${className}`}>{children}</p>
}

/** Short how-to, open the first time; open/closed is remembered on this device. */
function Guide() {
  const [open, setOpen] = useState(true)
  useEffect(() => {
    try { if (localStorage.getItem('kzora-batches-guide') === 'closed') setOpen(false) } catch { /* private mode */ }
  }, [])
  function toggle() {
    const next = !open
    setOpen(next)
    try { localStorage.setItem('kzora-batches-guide', next ? 'open' : 'closed') } catch { /* private mode */ }
  }
  return (
    <section className="rounded-2xl border border-outline-variant/40 bg-surface-container-lowest">
      <button type="button" onClick={toggle} className="w-full flex items-center justify-between gap-2 px-4 py-3 text-sm font-arabic font-bold text-on-surface">
        <span className="flex items-center gap-2"><Info size={16} className="text-primary" /> كيف تعمل هذه الصفحة؟</span>
        <ChevronDown size={16} className={`text-secondary transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="px-4 pb-4 flex flex-col gap-2 text-xs font-arabic text-on-surface leading-relaxed">
          <ol className="list-decimal pr-5 flex flex-col gap-1">
            <li>
              <b>وقت الإرسال:</b> اضغط «طباعة دفعة» للشركة، فتُجهَّز كل طلباتها الجاهزة التي لم تُطبع بعد. اطبع، ثم اضغط
              «تأكيد نجاح الطباعة». عندها تُحفظ الدفعة برقم، وتصبح طلباتها «تم الشحن».
            </li>
            <li>
              <b>عدّلت طلباً بعد إرساله؟</b> (المبلغ، القطع، العنوان، الشركة، أو ألغيته) يظهر تلقائياً في «تغيّر بعد الإرسال» أسفل الصفحة.
            </li>
            <li>
              <b>أبلغ الشركة:</b> «نسخ رسالة لموظف الشحن» تكتب لك الرسالة جاهزة، الصقها على واتساب الشركة، ثم اضغط «تم إبلاغ الشركة ✓».
            </li>
            <li>
              <b>ما الذي يدخل في الدفعة؟</b> صاحب المتجر يختار من بطاقة «ما الذي يُحسب جاهز للإرسال؟» تحت هذا الشرح: المؤكدة فقط، أو
              المؤكدة مع الطلبيات اليدوية، أو كل طلب لم يُطبع.
            </li>
            <li>
              <b>زبون رفض الاستلام؟</b> من صفحة الطلب اضغط «رفض الاستلام». بعدها يطلب منه الموقع الدفع المسبق بشام كاش في
              طلباته القادمة. وكل طلب يصبح «ملغي مرتجع» يضع العلامة تلقائياً. إزالتها من حساب صاحب المتجر فقط.
            </li>
          </ol>
          <p className="text-secondary">
            لم تنجح الطباعة؟ لا تضغط «تأكيد»، فلا يتغير شيء وتبقى الطلبات جاهزة لتطبعها مرة ثانية.
          </p>
        </div>
      )}
    </section>
  )
}

/** What «جاهز للإرسال» means under each choice — one line for the counters hint. */
const READY_TEXT: Record<ReadyMode, string> = {
  confirmed: 'طلبات «مؤكد» لم تُطبع بعد.',
  staff: 'طلبات «مؤكد» + الطلبيات اليدوية، لم تُطبع بعد.',
  all: 'كل طلب لم يُطبع بعد («مؤكد» أو «قيد الانتظار»).',
}

/** The owner picks what counts as «جاهز للإرسال»; everyone else sees the choice. */
function ReadyModeCard({ data, onSaved }: { data: Overview; onSaved: () => void }) {
  const [choice, setChoice] = useState<ReadyMode>(data.readyMode)
  const [saving, setSaving] = useState(false)
  useEffect(() => { setChoice(data.readyMode) }, [data.readyMode])
  const current = READY_MODES.find((m) => m.value === data.readyMode)!

  async function save() {
    setSaving(true)
    try {
      const res = await fetch('/api/admin/shipping-batches/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ready_mode: choice }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'تعذر الحفظ')
      toast.success('تم الحفظ')
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  // Staff: just say which rule is in use.
  if (!data.canSetReadyMode) {
    return (
      <Hint>
        <b className="text-on-surface">ما الذي يُطبع في الدفعة؟</b> {current.title}: {current.text}
      </Hint>
    )
  }

  return (
    <section className="bg-surface-container-lowest rounded-2xl shadow-ambient p-5 flex flex-col gap-3">
      <div>
        <h2 className="text-base font-arabic font-bold text-on-surface">ما الذي يُحسب «جاهز للإرسال»؟</h2>
        <Hint className="mt-0.5">
          اختر أي الطلبات تدخل تلقائياً في «طباعة دفعة». يمكنك تغييره في أي وقت، ولا يغيّر أي طلب، فقط ما يُطبع في الدفعة القادمة.
        </Hint>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        {READY_MODES.map((m) => (
          <label
            key={m.value}
            className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
              choice === m.value ? 'border-primary bg-primary/5' : 'border-outline-variant/40 hover:bg-surface-container'
            } ${!data.readyModeSettable ? 'opacity-60 cursor-not-allowed' : ''}`}
          >
            <input
              type="radio"
              name="ready-mode"
              className="mt-1 accent-primary"
              checked={choice === m.value}
              disabled={!data.readyModeSettable}
              onChange={() => setChoice(m.value)}
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-arabic font-bold text-on-surface">
                {m.title}{m.value === data.readyMode && <span className="text-[10px] font-normal text-primary mr-1.5">(المستعمل الآن)</span>}
              </span>
              <span className="text-[11px] font-arabic text-secondary leading-relaxed">{m.text}</span>
            </span>
          </label>
        ))}
      </div>
      {data.readyModeSettable ? (
        choice !== data.readyMode && (
          <button
            onClick={save}
            disabled={saving}
            className="self-start flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-white text-sm font-arabic font-bold hover:bg-primary/90 transition disabled:opacity-60"
          >
            {saving && <Loader2 size={15} className="animate-spin" />} حفظ الاختيار
          </button>
        )
      ) : (
        <Hint className="text-amber-800">
          لتفعيل هذا الاختيار يجب تشغيل ملف <span dir="ltr">{READY_MODE_SQL_FILE}</span> مرة واحدة في Supabase. حتى ذلك الحين تُطبع الطلبات المؤكدة فقط.
        </Hint>
      )}
    </section>
  )
}
