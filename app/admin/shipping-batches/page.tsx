'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Printer, Loader2, RefreshCw, History, Info, ChevronDown, AlertTriangle, Settings, Truck } from 'lucide-react'
import AdminHeader from '@/components/admin/AdminHeader'
import { READY_MODES, READY_MODE_SQL_FILE, type ChangedOrder, type ReadyMode } from '@/lib/shippingBatches'
import { CompanyChanges, SqlNote, openPrint } from './shared'

interface CompanyCard {
  slug: string
  name: string
  ready: number
  /** «تم التحويل للشحن», label not printed yet. */
  transferred: number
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

/** «18/12» and «2:04 ص» — the day over the time, narrow enough for a phone. */
function shortDate(iso: string): { day: string; time: string } {
  const d = new Date(iso)
  const day = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', timeZone: 'Asia/Damascus' })
  const time = d.toLocaleTimeString('ar-SY-u-nu-latn', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Damascus' })
  return { day, time }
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

  async function printBatch(c: CompanyCard, transferred = false) {
    const include = !!withUnconfirmed[c.slug]
    setBusy(c.slug)
    try {
      const res = await fetch(
        `/api/admin/shipping-batches/ready?company=${encodeURIComponent(c.slug)}${transferred ? '&transferred=1' : include ? '&include_unconfirmed=1' : ''}&t=${Date.now()}`,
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

  const totalChanged = changedByCompany.reduce((n, g) => n + g.list.length, 0)

  return (
    <div className="flex flex-col min-h-screen" dir="rtl">
      <AdminHeader />

      <div className="flex-1 p-4 md:p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-arabic font-semibold text-on-surface">دفعات الشحن</h1>
            <p className="text-xs font-arabic text-secondary mt-0.5">
              اطبع طلبات كل شركة بضغطة واحدة، وأبلغها إذا تغيّر طلب بعد إرساله.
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

        {data && !data.ready && <SqlNote />}

        {!data && loading && (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="animate-spin text-primary" size={28} />
          </div>
        )}

        {/* Only when something needs the owner: orders that changed after they were sent. */}
        {totalChanged > 0 && (
          <a
            href="#changes"
            className="flex items-center gap-3 p-4 rounded-2xl bg-red-50 border border-red-200 text-red-800 hover:bg-red-100 transition"
          >
            <AlertTriangle size={20} className="shrink-0" />
            <span className="flex-1 text-sm font-arabic leading-relaxed">
              <b>{totalChanged} {totalChanged === 1 ? 'طلب تغيّر' : 'طلبات تغيّرت'} بعد إرسالها</b>
              {' '}({changedByCompany.map((g) => g.company.name.trim()).join('، ')}). اضغط هنا لإبلاغ الشركة.
            </span>
            <ChevronDown size={18} className="shrink-0" />
          </a>
        )}

        {/* Company cards: one number, one button */}
        {data && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {data.companies.map((c) => {
              const include = !!withUnconfirmed[c.slug]
              const count = c.ready + (include ? c.unconfirmed : 0)
              const canInclude = data.readyMode !== 'all' && c.unconfirmed > 0
              return (
                <div
                  key={c.slug}
                  className={`bg-surface-container-lowest rounded-2xl shadow-ambient p-5 flex flex-col gap-3 ${count + c.transferred === 0 ? 'opacity-70' : ''}`}
                >
                  <h2 className="text-base font-arabic font-bold text-on-surface">{c.name}</h2>

                  <div className="flex flex-col items-center py-1">
                    <span className={`text-4xl font-label font-black ${count > 0 ? 'text-on-surface' : 'text-secondary'}`}>{count}</span>
                    <span className="text-xs font-arabic text-secondary mt-1">طلب جاهز للطباعة</span>
                  </div>

                  {count > 0 ? (
                    <button
                      onClick={() => printBatch(c)}
                      disabled={busy !== null}
                      className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-primary text-white text-sm font-arabic font-bold hover:bg-primary/90 transition disabled:opacity-50"
                    >
                      {busy === c.slug ? <Loader2 size={16} className="animate-spin" /> : <Printer size={16} />}
                      اطبع {count} طلب
                    </button>
                  ) : (
                    <p className="text-center text-xs font-arabic text-secondary py-3 rounded-xl bg-surface-container">
                      لا يوجد طلبات جاهزة
                    </p>
                  )}

                  {c.transferred > 0 && (
                    <button
                      onClick={() => printBatch(c, true)}
                      disabled={busy !== null}
                      className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-orange-500 text-white text-sm font-arabic font-bold hover:bg-orange-600 transition disabled:opacity-50"
                    >
                      <Truck size={16} /> اطبع {c.transferred} طلب محوّل للشحن
                    </button>
                  )}

                  {canInclude && (
                    <label className="flex items-center gap-2 text-xs font-arabic text-secondary cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={include}
                        onChange={(e) => setWithUnconfirmed((p) => ({ ...p, [c.slug]: e.target.checked }))}
                        className="w-4 h-4 accent-primary"
                      />
                      + {c.unconfirmed} {data.readyMode === 'staff' ? 'من الموقع ' : ''}لم {c.unconfirmed === 1 ? 'يتأكد' : 'تتأكد'} بعد (ضمّها للطباعة)
                    </label>
                  )}

                  {c.changed > 0 && (
                    <a href={`#changes-${c.slug}`} className="text-xs font-arabic font-bold text-red-700 hover:underline">
                      ⚠️ {c.changed} {c.changed === 1 ? 'طلب تغيّر' : 'طلبات تغيّرت'} بعد الإرسال، أبلغ الشركة ←
                    </a>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {data && (
          <Hint className="-mt-2">
            <b className="text-on-surface">جاهز للطباعة</b> = {READY_TEXT[data.readyMode]}
          </Hint>
        )}

        {/* Changed after sending */}
        {data?.ready && (
          <section id="changes" className="flex flex-col gap-3 scroll-mt-4">
            <div>
              <h2 className="text-base font-arabic font-bold text-on-surface">طلبات تغيّرت بعد إرسالها</h2>
              <Hint className="mt-0.5">
                عدّلت أو ألغيت طلباً بعد أن طُبع وذهب للشركة؟ يظهر هنا وحده. أرسل الرسالة للشركة، ثم اضغط «أبلغت الشركة ✓».
              </Hint>
            </div>
            {changedByCompany.length === 0 ? (
              <p className="text-sm font-arabic text-secondary bg-surface-container-lowest rounded-2xl shadow-ambient p-5">
                ✓ لا يوجد شيء لإبلاغه.
              </p>
            ) : (
              changedByCompany.map(({ company, list }) => (
                <div key={company.slug} id={`changes-${company.slug}`} className="scroll-mt-4">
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

        {/* History, folded */}
        {data?.ready && (
          <Fold
            title={<><History size={17} className="text-secondary" /> الدفعات السابقة ({data.history.length})</>}
          >
            <Hint>
              كل طباعة مؤكدة تُحفظ هنا برقم لكل شركة. «فتح» يعرض طلبات الدفعة وحالتها الآن، و«طباعة» يعيد طباعة إيصالاتها كما هي.
            </Hint>
            {data.history.length === 0 ? (
              <p className="text-sm font-arabic text-secondary">لا توجد دفعات بعد. أول طباعة تُحفظ هنا.</p>
            ) : (
              <div className="overflow-x-auto -mx-2 sm:-mx-4">
                <table className="w-full text-sm font-arabic">
                  <thead>
                    <tr className="text-xs text-secondary border-b border-outline-variant/40">
                      <th className="text-right font-medium px-2 sm:px-4 py-3">التاريخ</th>
                      <th className="text-right font-medium px-2 sm:px-4 py-3">الشركة</th>
                      <th className="text-right font-medium px-2 sm:px-4 py-3">الطلبات</th>
                      <th className="text-right font-medium px-2 sm:px-4 py-3 hidden sm:table-cell">الدفعة</th>
                      <th className="text-right font-medium px-2 sm:px-4 py-3 hidden md:table-cell">طبعها</th>
                      <th className="px-2 sm:px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/20">
                    {data.history.map((b) => (
                      <tr key={b.id} className="text-on-surface">
                        <td className="px-2 sm:px-4 py-3 whitespace-nowrap">
                          {shortDate(b.created_at).day}
                          <span className="block text-[11px] text-secondary">{shortDate(b.created_at).time}</span>
                        </td>
                        <td className="px-2 sm:px-4 py-3 whitespace-nowrap">{nameOf(b.shipping_company)}</td>
                        <td className="px-2 sm:px-4 py-3">
                          <span className="whitespace-nowrap">{b.order_count}</span>
                          {b.unreported != null && b.unreported > 0 && (
                            <span className="block w-fit mt-0.5 rounded-lg px-1.5 py-0.5 text-[10px] font-bold bg-red-50 text-red-700 border border-red-200 whitespace-nowrap">
                              {b.unreported} لم يُبلَّغ
                            </span>
                          )}
                        </td>
                        <td className="px-2 sm:px-4 py-3 hidden sm:table-cell">
                          <span className="whitespace-nowrap">رقم {b.batch_number}</span>
                          {b.source === 'selection' && <span className="block text-[11px] text-secondary">طلبات محددة</span>}
                        </td>
                        <td className="px-2 sm:px-4 py-3 whitespace-nowrap text-secondary hidden md:table-cell">{b.printed_by_name || '—'}</td>
                        <td className="px-2 sm:px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 justify-end">
                            <Link href={`/admin/shipping-batches/${b.id}`} className="px-3 py-1.5 rounded-lg bg-surface-container text-xs font-bold hover:bg-surface-container-high transition">
                              فتح
                            </Link>
                            <button
                              onClick={() => reprintBatch(b.id)}
                              disabled={busy !== null}
                              title="إعادة طباعة الدفعة"
                              aria-label="إعادة طباعة الدفعة"
                              className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg bg-surface-container text-xs font-bold hover:bg-surface-container-high transition disabled:opacity-50"
                            >
                              {busy === b.id ? <Loader2 size={13} className="animate-spin" /> : <Printer size={13} />}<span className="hidden sm:inline">طباعة</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Fold>
        )}

        {/* Settings, folded, at the end (store owner only; others see the rule above the cards) */}
        {data?.canSetReadyMode && (
          <Fold title={<><Settings size={17} className="text-secondary" /> الإعدادات: ما الذي يُحسب جاهزاً للطباعة؟</>}>
            <ReadyModeCard data={data} onSaved={load} />
          </Fold>
        )}
      </div>
    </div>
  )
}

function Hint({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <p className={`text-[11px] font-arabic text-secondary leading-relaxed ${className}`}>{children}</p>
}

/** A closed section that opens on tap. */
function Fold({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="bg-surface-container-lowest rounded-2xl shadow-ambient">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between gap-2 px-4 py-3.5 text-sm font-arabic font-bold text-on-surface"
      >
        <span className="flex items-center gap-2">{title}</span>
        <ChevronDown size={16} className={`text-secondary transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="px-4 pb-4 flex flex-col gap-3">{children}</div>}
    </section>
  )
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-5 w-5 shrink-0 rounded-full bg-primary text-white text-[11px] font-label font-bold flex items-center justify-center">{n}</span>
      <span className="text-on-surface">{children}</span>
    </span>
  )
}

/** The three steps in one line; the full explanation opens on tap (remembered on this device). */
function Guide() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    try { if (localStorage.getItem('kzora-batches-guide-v2') === 'open') setOpen(true) } catch { /* private mode */ }
  }, [])
  function toggle() {
    const next = !open
    setOpen(next)
    try { localStorage.setItem('kzora-batches-guide-v2', next ? 'open' : 'closed') } catch { /* private mode */ }
  }
  return (
    <section className="rounded-2xl border border-outline-variant/40 bg-surface-container-lowest px-4 py-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs font-arabic">
        <Step n={1}>اطبع طلبات الشركة</Step>
        <span className="text-secondary">←</span>
        <Step n={2}>أكّد أن الورق طلع</Step>
        <span className="text-secondary">←</span>
        <Step n={3}>تغيّر طلب؟ أبلغ الشركة</Step>
        <button type="button" onClick={toggle} className="mr-auto flex items-center gap-1 text-secondary hover:text-on-surface">
          <Info size={14} /> {open ? 'إخفاء الشرح' : 'شرح مفصل'}
        </button>
      </div>
      {open && (
        <div className="pt-2 border-t border-outline-variant/30 flex flex-col gap-2 text-xs font-arabic text-on-surface leading-relaxed">
          <ol className="list-decimal pr-5 flex flex-col gap-1">
            <li>
              <b>وقت الإرسال:</b> اضغط «اطبع» على بطاقة الشركة، فتُجهَّز كل طلباتها الجاهزة التي لم تُطبع بعد. اطبع، ثم اضغط
              «الورق طلع تمام». عندها تُحفظ الدفعة برقم، وتصبح طلباتها «تم الشحن».
            </li>
            <li>
              <b>ترسل الطلبات للشركة ليلاً وتطبعها في اليوم التالي؟</b> اضغط «تم التحويل للشحن» في صفحة الطباعة، فيصبح الطلب برتقالياً.
              في اليوم التالي اضغط الزر البرتقالي على بطاقة الشركة، اطبع، ثم «الورق طلع تمام».
            </li>
            <li>
              <b>عدّلت طلباً بعد إرساله؟</b> (المبلغ، القطع، العنوان، الشركة، أو ألغيته) يظهر شريط أحمر أعلى الصفحة، ويظهر الطلب في «طلبات تغيّرت بعد إرسالها».
            </li>
            <li>
              <b>أبلغ الشركة:</b> «انسخ الرسالة» تكتب لك الرسالة جاهزة، الصقها على واتساب الشركة، ثم اضغط «أبلغت الشركة ✓».
            </li>
            <li>
              <b>ما الذي يدخل في الطباعة؟</b> صاحب المتجر يختار من «الإعدادات» آخر الصفحة: المؤكدة فقط، أو
              المؤكدة مع الطلبيات اليدوية، أو كل طلب لم يُطبع. والطلبات التي لم تتأكد بعد تُضم بخانة «ضمّها للطباعة» على البطاقة.
            </li>
            <li>
              <b>زبون رفض الاستلام؟</b> من صفحة الطلب اضغط «رفض الاستلام». بعدها يطلب منه الموقع الدفع المسبق بشام كاش في
              طلباته القادمة. وكل طلب يصبح «ملغي مرتجع» يضع العلامة تلقائياً. إزالتها من حساب صاحب المتجر فقط.
            </li>
          </ol>
          <p className="text-secondary">
            لم تنجح الطباعة؟ لا تضغط «الورق طلع تمام»، فلا يتغير شيء وتبقى الطلبات جاهزة لتطبعها مرة ثانية.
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
    <div className="flex flex-col gap-3">
      <Hint>
        اختر أي الطلبات تدخل تلقائياً في زر «اطبع». يمكنك تغييره في أي وقت، ولا يغيّر أي طلب، فقط ما يُطبع في المرة القادمة.
      </Hint>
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
    </div>
  )
}
