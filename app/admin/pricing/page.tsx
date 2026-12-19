'use client'

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import AdminHeader from '@/components/admin/AdminHeader'
import { ChevronDown, Coins, Eye, EyeOff, History, Info, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import {
  PRICING_SQL_FILE, ROUNDING_OPTIONS, proposePrice, roundTo, samePrices, validPrices,
  type PriceFields, type PricingProduct, type UsdChange,
} from '@/lib/pricing'

interface Overview {
  ready: boolean
  settings: { show_usd: boolean; usd_rate: number | null; syp_rounding: number }
  categories: { id: string; name: string }[]
  products: PricingProduct[]
  history: HistoryRow[]
}
interface HistoryRow {
  id: string; label: string; usd_rate: number | null; syp_rounding: number | null
  product_count: number; skipped_count: number; created_by_name: string | null; created_at: string
}
interface LogItem { id: string; name: string; before: PriceFields; after: PriceFields }

/** One row of the preview. `after` null = cannot be changed (see `reason`). */
interface Row {
  id: string
  name: string
  published: boolean
  before: PriceFields
  after: PriceFields | null
  reason?: string
}

const ALL = '__all__'
const CARD = 'bg-surface-container-lowest rounded-2xl p-4 md:p-5 shadow-ambient'
const FIELD = 'w-full px-3 py-2.5 rounded-xl bg-surface-container text-sm font-arabic text-on-surface outline-none focus:ring-2 focus:ring-primary/40'
const BTN_PRIMARY = 'inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-arabic font-medium hover:bg-primary-container transition-colors disabled:opacity-60 disabled:cursor-not-allowed'
const BTN_SOFT = 'inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-surface-container text-sm font-arabic font-medium text-on-surface hover:bg-surface-container-high transition-colors disabled:opacity-60 disabled:cursor-not-allowed'

const lira = (n: number | null) => (n == null ? '—' : `${Math.round(n).toLocaleString('en-US')}`)
const usd = (n: number | null) => (n == null ? '—' : `$${Number(n.toFixed(2))}`)

function shortDate(iso: string): string {
  const d = new Date(iso)
  const day = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Damascus' })
  const time = d.toLocaleTimeString('ar-SY-u-nu-latn', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Damascus' })
  return `${day}، ${time}`
}

export default function PricingPage() {
  const [data, setData] = useState<Overview | null>(null)
  const [loading, setLoading] = useState(true)

  // Rate & rounding as typed (saving them is separate from applying prices).
  const [rate, setRate] = useState('')
  const [rounding, setRounding] = useState(10)
  const [savingSettings, setSavingSettings] = useState(false)

  // Which products, and how their dollar price changes.
  const [category, setCategory] = useState(ALL)
  const [usdFilter, setUsdFilter] = useState(ALL)
  const [withHidden, setWithHidden] = useState(false)
  const [mode, setMode] = useState<UsdChange['kind']>('keep')
  const [modeValue, setModeValue] = useState('')

  // Preview.
  const [rows, setRows] = useState<Row[] | null>(null)
  const [previewTitle, setPreviewTitle] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [label, setLabel] = useState('')
  const [applying, setApplying] = useState(false)

  const [openLog, setOpenLog] = useState<string | null>(null)
  const [logItems, setLogItems] = useState<Record<string, LogItem[]>>({})

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/pricing?t=${Date.now()}`, { cache: 'no-store' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'تعذر تحميل صفحة الأسعار')
      setData(d)
      return d as Overview
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر تحميل صفحة الأسعار')
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load().then((d) => {
      if (!d) return
      if (d.settings.usd_rate) setRate(String(d.settings.usd_rate))
      setRounding(d.settings.syp_rounding)
    })
  }, [load])

  const rateNum = Number(rate)
  const rateOk = Number.isFinite(rateNum) && rateNum > 0

  // Products the filters pick, and the dollar-price groups to choose from.
  const inScope = useMemo(() => (data?.products ?? []).filter((p) =>
    (withHidden || p.is_published) && (category === ALL || p.category_id === category)
  ), [data, withHidden, category])
  const usdGroups = useMemo(() => {
    const m = new Map<number, number>()
    for (const p of inScope) m.set(p.price_usd, (m.get(p.price_usd) ?? 0) + 1)
    return Array.from(m.entries()).sort((a, b) => a[0] - b[0])
  }, [inScope])
  useEffect(() => {
    if (usdFilter !== ALL && !usdGroups.some(([v]) => String(v) === usdFilter)) setUsdFilter(ALL)
  }, [usdGroups, usdFilter])

  // Any filter / mode / rate change makes an open preview stale: close it.
  useEffect(() => { setRows(null) }, [category, usdFilter, withHidden, mode, modeValue, rate, rounding])

  function buildPreview() {
    if (!data) return
    if (!rateOk) { toast.error('اكتب سعر الدولار أولاً'); return }
    let change: UsdChange = { kind: 'keep' }
    if (mode !== 'keep') {
      const v = Number(modeValue)
      if (!Number.isFinite(v) || (mode === 'set' && v <= 0) || (mode === 'percent' && (v <= -100 || v === 0))) {
        toast.error(mode === 'set' ? 'اكتب السعر الجديد بالدولار' : 'اكتب النسبة، مثلاً 10 أو -5')
        return
      }
      change = { kind: mode, value: v } as UsdChange
    }
    const picked = inScope.filter((p) => usdFilter === ALL || String(p.price_usd) === usdFilter)
    const next: Row[] = picked.map((p) => {
      const before: PriceFields = pickFields(p)
      if (!(p.price_usd > 0)) return { id: p.id, name: p.name, published: p.is_published, before, after: null, reason: 'لا يوجد سعر بالدولار' }
      const after = proposePrice(before, change, rateNum, rounding)
      if (!after) return { id: p.id, name: p.name, published: p.is_published, before, after: null, reason: 'سعر التخفيض ناقص بإحدى العملتين أو لن يبقى أقل من السعر — عدّله من صفحة المنتج' }
      return { id: p.id, name: p.name, published: p.is_published, before, after }
    })
    const what = [
      category === ALL ? 'كل الأقسام' : `قسم ${data.categories.find((c) => c.id === category)?.name ?? ''}`,
      usdFilter === ALL ? null : `سعرها ${usdFilter}$`,
    ].filter(Boolean).join('، ')
    const how = mode === 'keep' ? `الليرة = الدولار × ${rateNum}` :
      mode === 'set' ? `سعر جديد ${modeValue}$، والليرة × ${rateNum}` : `الدولار ${Number(modeValue) > 0 ? '+' : ''}${modeValue}%، والليرة × ${rateNum}`
    openPreview(next, `${what} — ${how}`)
  }

  function openPreview(next: Row[], title: string) {
    setRows(next)
    setPreviewTitle(title)
    setLabel(title)
    setSelected(new Set(next.filter((r) => r.after && !samePrices(r.before, r.after)).map((r) => r.id)))
  }

  async function saveSettings(patch: Record<string, unknown>, okMsg: string) {
    setSavingSettings(true)
    try {
      const res = await fetch('/api/admin/pricing/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'تعذر الحفظ')
      toast.success(okMsg)
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر الحفظ')
    } finally {
      setSavingSettings(false)
    }
  }

  function toggleUsd() {
    if (!data) return
    const show = !data.settings.show_usd
    const msg = show
      ? 'إظهار الدولار للزبائن؟ سيظهر زر تبديل العملة في المتجر ويستطيع الزبون الطلب بالدولار.'
      : 'إخفاء الدولار عن الزبائن؟ كل الأسعار في المتجر ستظهر بالليرة السورية فقط.'
    if (!confirm(msg)) return
    saveSettings({ show_usd: show }, show ? 'الدولار ظاهر الآن للزبائن' : 'الدولار مخفي الآن عن الزبائن')
  }

  const changing = rows?.filter((r) => r.after && selected.has(r.id) && !samePrices(r.before, r.after!)) ?? []

  async function apply() {
    if (changing.length === 0) return
    if (!confirm(`تغيير أسعار ${changing.length} منتج كما في المعاينة؟ ستظهر الأسعار الجديدة للزبائن فوراً. يمكنك الرجوع عنها لاحقاً من «سجل تعديل الأسعار».`)) return
    setApplying(true)
    try {
      const res = await fetch('/api/admin/pricing/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label,
          usd_rate: rateOk ? rateNum : null,
          syp_rounding: rounding,
          items: changing.map((r) => ({ id: r.id, before: r.before, after: r.after })),
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'تعذر تطبيق الأسعار')
      toast.success(d.skipped > 0
        ? `تغيّر سعر ${d.applied} منتج. ${d.skipped} منتج تغيّر سعره من مكان آخر فلم يُلمس.`
        : `تغيّر سعر ${d.applied} منتج`)
      setRows(null)
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر تطبيق الأسعار')
    } finally {
      setApplying(false)
    }
  }

  async function fetchLog(id: string): Promise<LogItem[] | null> {
    if (logItems[id]) return logItems[id]
    try {
      const res = await fetch(`/api/admin/pricing/${id}`, { cache: 'no-store' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error)
      setLogItems((m) => ({ ...m, [id]: d.items }))
      return d.items as LogItem[]
    } catch {
      toast.error('تعذر تحميل التفاصيل')
      return null
    }
  }

  async function toggleLog(id: string) {
    if (openLog === id) { setOpenLog(null); return }
    if (await fetchLog(id)) setOpenLog(id)
  }

  /** Preview putting the prices back to what they were before this change. */
  async function previewRevert(h: HistoryRow) {
    const items = await fetchLog(h.id)
    const fresh = await load()
    if (!items || !fresh) return
    const now = new Map(fresh.products.map((p) => [p.id, p]))
    const next: Row[] = items.map((it) => {
      const p = now.get(it.id)
      if (!p) return { id: it.id, name: it.name, published: false, before: it.after, after: null, reason: 'المنتج لم يعد موجوداً' }
      const current = pickFields(p)
      if (!samePrices(current, it.after)) return { id: it.id, name: p.name, published: p.is_published, before: current, after: null, reason: 'تغيّر سعره بعد هذا التعديل' }
      if (!validPrices(it.before)) return { id: it.id, name: p.name, published: p.is_published, before: current, after: null, reason: 'السعر القديم غير صالح' }
      return { id: it.id, name: p.name, published: p.is_published, before: current, after: it.before }
    })
    openPreview(next, `استرجاع الأسعار قبل تعديل ${shortDate(h.created_at)}`)
    setTimeout(() => document.getElementById('price-preview')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }

  if (!data) {
    return (
      <PageFrame>
        {loading
          ? <div className="flex justify-center py-20"><Loader2 className="animate-spin text-primary" /></div>
          : <div className="bg-surface-container-lowest rounded-2xl p-10 text-center text-sm font-arabic text-secondary shadow-ambient">تعذر تحميل الصفحة. اضغط تحديث المتصفح.</div>}
      </PageFrame>
    )
  }
  const s = data.settings

  return (
    <PageFrame>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-arabic text-secondary leading-relaxed">
          سعر الدولار، وإظهار الدولار للزبائن، وتغيير أسعار عدة منتجات دفعة واحدة. لا يتغير أي سعر قبل أن ترى المعاينة وتضغط «تطبيق».
        </p>
        <button onClick={() => load()} className={BTN_SOFT} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> تحديث
        </button>
      </div>

      {!data.ready && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-arabic text-amber-900 leading-relaxed">
          يحتاج تشغيل ملف <span dir="ltr" className="font-mono">{PRICING_SQL_FILE}</span> في Supabase لحفظ الإعدادات وتطبيق الأسعار. المعاينة تعمل الآن.
          وحتى ذلك الحين الدولار مخفي عن الزبائن.
        </div>
      )}

      <Guide rate={rateOk ? rateNum : 150} />

      {/* ── Dollar visibility ── */}
      <section className={`${CARD} flex flex-col md:flex-row md:items-center gap-3`}>
        <div className="flex-1">
          <h2 className="text-sm font-arabic font-bold text-on-surface flex items-center gap-2">
            {s.show_usd ? <Eye size={16} className="text-primary" /> : <EyeOff size={16} className="text-secondary" />}
            الدولار في المتجر
          </h2>
          <p className="text-xs font-arabic text-secondary mt-1 leading-relaxed">
            {s.show_usd
              ? 'ظاهر: يستطيع الزبون تبديل العملة إلى الدولار والطلب به.'
              : 'مخفي: كل الأسعار تظهر للزبائن بالليرة السورية فقط، وكل الطلبات تُسجَّل بالليرة. لوحة التحكم تبقى تعرض العملتين.'}
          </p>
        </div>
        <button onClick={toggleUsd} disabled={!data.ready || savingSettings} className={BTN_SOFT}>
          {s.show_usd ? <><EyeOff size={15} /> إخفاء الدولار</> : <><Eye size={15} /> إظهار الدولار</>}
        </button>
      </section>
      <Hint className="-mt-4 px-1">
        لماذا مخفي؟ حسب تعميم التعامل بالليرة السورية حصراً، يجب ألا يرى الزبون أي سعر بالدولار. أسعار الدولار تبقى محفوظة عندك
        هنا في لوحة التحكم، وتستطيع إظهارها للزبائن من جديد بهذا الزر في أي وقت.
      </Hint>

      {/* ── Bulk price change ── */}
      <section className={`${CARD} flex flex-col gap-4`}>
        <h2 className="text-sm font-arabic font-bold text-on-surface flex items-center gap-2">
          <Coins size={16} className="text-primary" /> تعديل الأسعار
        </h2>

        <Step n={1} title="سعر الدولار">
          كم ليرة يساوي الدولار اليوم. منه يُحسب سعر كل حذاء بالليرة: السعر بالدولار × سعر الدولار.
        </Step>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-arabic text-secondary">سعر الدولار (كم ليرة)</span>
            <input type="number" inputMode="decimal" min={0} value={rate} onChange={(e) => setRate(e.target.value)} placeholder="مثلاً 150" className={`${FIELD} tabular-nums`} dir="ltr" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-arabic text-secondary">تقريب السعر بالليرة لأقرب</span>
            <select value={rounding} onChange={(e) => setRounding(Number(e.target.value))} className={FIELD}>
              {ROUNDING_OPTIONS.map((r) => <option key={r} value={r}>{r === 1 ? 'ليرة واحدة (بدون تقريب)' : `${r} ليرة`}</option>)}
            </select>
          </label>
          <button
            onClick={() => saveSettings({ usd_rate: rateOk ? rateNum : null, syp_rounding: rounding }, 'حُفظ سعر الدولار. لم يتغير أي سعر.')}
            disabled={!data.ready || savingSettings || (rate !== '' && !rateOk)}
            className={BTN_SOFT}
          >
            حفظ سعر الدولار
          </button>
        </div>
        <Hint className="-mt-2">
          <b>التقريب</b> يجعل السعر رقماً مرتباً: مع «10 ليرة» يصبح {lira(2338)} ← {lira(roundTo(2338, 10))}، ومع «50 ليرة» يصبح {lira(roundTo(2338, 50))}.
          <br />
          <b>«حفظ سعر الدولار»</b> يحفظ الرقم فقط للمرة القادمة، <b>ولا يغيّر سعر أي منتج</b>.
          {s.usd_rate ? <> المحفوظ الآن: <b dir="ltr">{s.usd_rate}</b> ليرة.</> : null}
        </Hint>

        <div className="h-px bg-outline-variant/30" />

        <Step n={2} title="أي منتجات تريد تغييرها؟">
          اختر قسماً، أو اختر كل المنتجات التي لها نفس السعر الآن (مثلاً كل الأحذية التي سعرها 15$)، أو اترك «الكل».
        </Step>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-arabic text-secondary">القسم</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)} className={FIELD}>
              <option value={ALL}>كل الأقسام</option>
              {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-arabic text-secondary">المنتجات التي سعرها الآن</span>
            <select value={usdFilter} onChange={(e) => setUsdFilter(e.target.value)} className={FIELD}>
              <option value={ALL}>كل الأسعار ({inScope.length} منتج)</option>
              {usdGroups.map(([v, n]) => <option key={v} value={String(v)}>{v}$ ({n} منتج)</option>)}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-2 text-xs font-arabic text-on-surface w-fit cursor-pointer">
          <input type="checkbox" checked={withHidden} onChange={(e) => setWithHidden(e.target.checked)} className="accent-[#785600]" />
          مع المنتجات غير المنشورة <span className="text-secondary">(المخفية عن المتجر)</span>
        </label>

        <div className="h-px bg-outline-variant/30" />

        <Step n={3} title="كيف يتغير السعر؟">
          اختر واحداً من الثلاثة. التخفيض (السعر المشطوب) يتغير معه ويبقى بنفس نسبة الخصم.
        </Step>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            {([
              ['keep', 'يبقى كما هو (أعد حساب الليرة فقط)'],
              ['set', 'سعر جديد بالدولار'],
              ['percent', 'رفع أو تخفيض بنسبة %'],
            ] as const).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setMode(k)}
                className={`px-3 py-2 rounded-xl text-xs font-arabic font-medium border transition-colors ${mode === k ? 'bg-primary/10 border-primary text-primary' : 'bg-surface-container border-transparent text-on-surface'}`}
              >
                {l}
              </button>
            ))}
          </div>
          {mode !== 'keep' && (
            <input
              type="number" inputMode="decimal" value={modeValue} onChange={(e) => setModeValue(e.target.value)}
              placeholder={mode === 'set' ? 'السعر الجديد بالدولار، مثلاً 16' : 'النسبة، مثلاً 10 أو -5'}
              className={`${FIELD} sm:max-w-xs tabular-nums`} dir="ltr"
            />
          )}
          <ModeExample mode={mode} value={Number(modeValue)} rate={rateOk ? rateNum : 0} rounding={rounding} />
        </div>

        <div className="h-px bg-outline-variant/30" />

        <Step n={4} title="شاهد النتيجة قبل أي تغيير">
          «معاينة» تعرض لك كل منتج: سعره الآن وسعره بعد التغيير. لا يتغير شيء في المتجر بعد.
        </Step>

        <div>
          <button onClick={buildPreview} disabled={!rateOk} className={BTN_PRIMARY}>
            <Eye size={15} /> معاينة الأسعار الجديدة
          </button>
        </div>
      </section>

      {/* ── Preview ── */}
      {rows && (
        <section id="price-preview" className={`${CARD} flex flex-col gap-3 scroll-mt-24`}>
          <div>
            <h2 className="text-sm font-arabic font-bold text-on-surface">المعاينة</h2>
            <p className="text-xs font-arabic text-secondary mt-0.5">{previewTitle}</p>
            <Hint className="mt-2">
              الرقم <span className="line-through">المشطوب</span> هو السعر الآن، والرقم <b>الغامق</b> هو السعر الجديد.
              أزل علامة ✓ عن أي منتج لا تريد تغييره. المنتج الرمادي لن يتغير، والسبب مكتوب تحت اسمه.
              <br />
              إذا كان كل شيء صحيحاً اضغط <b>«تطبيق الأسعار»</b>: عندها فقط تتغير الأسعار في المتجر، ويُحفظ التعديل في السجل.
            </Hint>
          </div>
          {rows.length === 0 ? (
            <p className="text-sm font-arabic text-secondary py-6 text-center">لا توجد منتجات بهذا الاختيار</p>
          ) : (
            <div className="overflow-x-auto -mx-4 md:mx-0">
              <table className="w-full text-sm font-arabic">
                <thead>
                  <tr className="text-xs text-secondary border-b border-outline-variant/40">
                    <th className="px-2 py-2 w-8">
                      <input
                        type="checkbox"
                        aria-label="تحديد الكل"
                        className="accent-[#785600]"
                        checked={rows.some((r) => r.after && !samePrices(r.before, r.after)) && rows.filter((r) => r.after && !samePrices(r.before, r.after)).every((r) => selected.has(r.id))}
                        onChange={(e) => setSelected(e.target.checked ? new Set(rows.filter((r) => r.after && !samePrices(r.before, r.after)).map((r) => r.id)) : new Set())}
                      />
                    </th>
                    <th className="text-right font-medium px-2 py-2">المنتج</th>
                    <th className="text-right font-medium px-2 py-2">الدولار</th>
                    <th className="text-right font-medium px-2 py-2">الليرة</th>
                    <th className="text-right font-medium px-2 py-2 hidden md:table-cell">التخفيض بالليرة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/20">
                  {rows.map((r) => {
                    const same = r.after ? samePrices(r.before, r.after) : false
                    const disabled = !r.after || same
                    return (
                      <tr key={r.id} className={disabled ? 'text-secondary' : 'text-on-surface'}>
                        <td className="px-2 py-2.5 align-top">
                          <input
                            type="checkbox" className="accent-[#785600]" disabled={disabled}
                            aria-label={`تغيير ${r.name}`}
                            checked={!disabled && selected.has(r.id)}
                            onChange={(e) => setSelected((prev) => {
                              const n = new Set(prev)
                              if (e.target.checked) n.add(r.id); else n.delete(r.id)
                              return n
                            })}
                          />
                        </td>
                        <td className="px-2 py-2.5 align-top">
                          <span dir="auto">{r.name}</span>
                          {!r.published && <span className="text-[10px] text-secondary"> (غير منشور)</span>}
                          {!r.after && <div className="text-[11px] text-amber-800">{r.reason}</div>}
                          {same && <div className="text-[11px]">لا تغيير</div>}
                        </td>
                        <td className="px-2 py-2.5 align-top whitespace-nowrap" dir="ltr" style={{ textAlign: 'right' }}>
                          <Change a={usd(r.before.price_usd)} b={r.after ? usd(r.after.price_usd) : null} />
                        </td>
                        <td className="px-2 py-2.5 align-top whitespace-nowrap" dir="ltr" style={{ textAlign: 'right' }}>
                          <Change a={lira(r.before.price_syp)} b={r.after ? lira(r.after.price_syp) : null} />
                          {(r.before.discount_price_syp != null || r.after?.discount_price_syp != null) && (
                            <div className="md:hidden text-[11px] text-secondary">
                              تخفيض <Change a={lira(r.before.discount_price_syp)} b={r.after ? lira(r.after.discount_price_syp) : null} />
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2.5 align-top whitespace-nowrap hidden md:table-cell" dir="ltr" style={{ textAlign: 'right' }}>
                          {r.before.discount_price_syp == null && r.after?.discount_price_syp == null
                            ? <span className="text-secondary">—</span>
                            : <Change a={lira(r.before.discount_price_syp)} b={r.after ? lira(r.after.discount_price_syp) : null} />}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3 sm:items-center pt-2 border-t border-outline-variant/30">
            <p className="text-sm font-arabic text-on-surface flex-1">
              سيتغير سعر <b>{changing.length}</b> منتج.
              <span className="text-xs text-secondary"> غير المحدد لا يتغير.</span>
            </p>
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="ملاحظة للسجل (اختياري)" className={`${FIELD} sm:max-w-xs`} />
            <button onClick={apply} disabled={!data.ready || applying || changing.length === 0} className={BTN_PRIMARY}>
              {applying ? <Loader2 size={15} className="animate-spin" /> : <Coins size={15} />} تطبيق الأسعار
            </button>
          </div>
        </section>
      )}

      {/* ── History ── */}
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-arabic font-bold text-on-surface flex items-center gap-2">
          <History size={16} className="text-secondary" /> سجل تعديل الأسعار
        </h2>
        <Hint className="-mt-1">
          كل مرة تضغط «تطبيق الأسعار» يُحفظ هنا: متى، ومن، وما هي الأسعار قبل وبعد («التفاصيل»).
          إذا أخطأت اضغط <b>«استرجاع»</b>: تظهر لك معاينة لإرجاع الأسعار كما كانت، ثم تضغط «تطبيق الأسعار» لتأكيد الإرجاع.
        </Hint>
        {data.history.length === 0 ? (
          <div className="bg-surface-container-lowest rounded-2xl p-8 text-center text-sm font-arabic text-secondary shadow-ambient">
            لم تُعدَّل الأسعار دفعة واحدة بعد
          </div>
        ) : (
          <div className="bg-surface-container-lowest rounded-2xl shadow-ambient overflow-x-auto">
            <table className="w-full text-sm font-arabic">
              <thead>
                <tr className="text-xs text-secondary border-b border-outline-variant/40">
                  <th className="text-right font-medium px-3 py-3">التاريخ</th>
                  <th className="text-right font-medium px-3 py-3 min-w-[120px]">التعديل</th>
                  <th className="text-right font-medium px-3 py-3">المنتجات</th>
                  <th className="text-right font-medium px-3 py-3 hidden md:table-cell">من</th>
                  <th className="px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/20">
                {data.history.map((h) => (
                  <Fragment key={h.id}>
                    <tr className="text-on-surface">
                      <td className="px-3 py-3 whitespace-nowrap">{shortDate(h.created_at)}</td>
                      <td className="px-3 py-3">
                        {h.label || '—'}
                        {h.usd_rate ? <div className="text-[11px] text-secondary">الدولار <span dir="ltr">{Number(h.usd_rate)}</span> ليرة</div> : null}
                      </td>
                      <td className="px-3 py-3">
                        {h.product_count}
                        {h.skipped_count > 0 && <span className="text-[11px] text-secondary"> (+{h.skipped_count} لم يُلمس)</span>}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-secondary hidden md:table-cell">{h.created_by_name || '—'}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="flex flex-col sm:flex-row gap-1.5 justify-end">
                          <button onClick={() => toggleLog(h.id)} className="px-2.5 py-1.5 rounded-lg bg-surface-container text-xs font-bold text-on-surface">
                            {openLog === h.id ? 'إخفاء' : 'التفاصيل'}
                          </button>
                          <button onClick={() => previewRevert(h)} title="معاينة إرجاع الأسعار كما كانت قبل هذا التعديل" className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-surface-container text-xs font-bold text-on-surface">
                            <RotateCcw size={12} /> استرجاع
                          </button>
                        </div>
                      </td>
                    </tr>
                    {openLog === h.id && (
                      <tr>
                        <td colSpan={5} className="px-3 pb-4">
                          <div className="rounded-xl bg-surface-container/60 p-3 overflow-x-auto">
                            <table className="w-full text-xs font-arabic">
                              <thead>
                                <tr className="text-secondary">
                                  <th className="text-right font-medium px-2 py-1.5">المنتج</th>
                                  <th className="text-right font-medium px-2 py-1.5">الدولار</th>
                                  <th className="text-right font-medium px-2 py-1.5">الليرة</th>
                                  <th className="text-right font-medium px-2 py-1.5">التخفيض بالليرة</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(logItems[h.id] ?? []).map((it) => (
                                  <tr key={it.id}>
                                    <td className="px-2 py-1.5" dir="auto">{it.name}</td>
                                    <td className="px-2 py-1.5 whitespace-nowrap" dir="ltr" style={{ textAlign: 'right' }}><Change a={usd(it.before.price_usd)} b={usd(it.after.price_usd)} /></td>
                                    <td className="px-2 py-1.5 whitespace-nowrap" dir="ltr" style={{ textAlign: 'right' }}><Change a={lira(it.before.price_syp)} b={lira(it.after.price_syp)} /></td>
                                    <td className="px-2 py-1.5 whitespace-nowrap" dir="ltr" style={{ textAlign: 'right' }}><Change a={lira(it.before.discount_price_syp)} b={lira(it.after.discount_price_syp)} /></td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </PageFrame>
  )
}

/** Same frame as the other admin pages: the top bar (title, breadcrumbs) + padding. */
function PageFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col min-h-screen" dir="rtl">
      <AdminHeader />
      <div className="flex-1 p-4 md:p-6 w-full max-w-5xl flex flex-col gap-6">{children}</div>
    </div>
  )
}

function Hint({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <p className={`text-[11px] font-arabic text-secondary leading-relaxed ${className}`}>{children}</p>
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center justify-center shrink-0">{n}</span>
      <div>
        <p className="text-sm font-arabic font-bold text-on-surface">{title}</p>
        <p className="text-[11px] font-arabic text-secondary leading-relaxed mt-0.5">{children}</p>
      </div>
    </div>
  )
}

/** A worked example of the chosen mode, with the typed rate — «حذاء سعره 15$ يصبح…». */
function ModeExample({ mode, value, rate, rounding }: { mode: UsdChange['kind']; value: number; rate: number; rounding: number }) {
  const r = rate > 0 ? rate : 150
  const base = 15
  let text: React.ReactNode
  if (mode === 'keep') {
    text = <>مثال: حذاء سعره {base}$ يبقى {base}$، وسعره بالليرة يصبح {base} × {r} = <b>{lira(roundTo(base * r, rounding))}</b> ل.س. استعمله عندما يتغير سعر الدولار فقط.</>
  } else if (mode === 'set') {
    const v = value > 0 ? value : 16
    text = <>مثال: كل المنتجات المختارة يصبح سعرها {v}$، وبالليرة {v} × {r} = <b>{lira(roundTo(v * r, rounding))}</b> ل.س. استعمله مع «المنتجات التي سعرها الآن» لتغيير مجموعة كاملة معاً.</>
  } else {
    const v = Number.isFinite(value) && value !== 0 ? value : 10
    const nu = Math.round(base * (1 + v / 100) * 100) / 100
    text = <>اكتب 10 للرفع 10%، أو -5 للتخفيض 5%. مثال بنسبة {v > 0 ? '+' : ''}{v}%: حذاء {base}$ يصبح {nu}$، وبالليرة <b>{lira(roundTo(nu * r, rounding))}</b> ل.س.</>
  }
  return <Hint className="bg-surface-container/60 rounded-xl px-3 py-2">{text}</Hint>
}

/** Collapsible «كيف تعمل هذه الصفحة؟» — open the first time, remembered after. */
function Guide({ rate }: { rate: number }) {
  const [open, setOpen] = useState(true)
  useEffect(() => {
    try { if (localStorage.getItem('kzora-pricing-guide') === 'closed') setOpen(false) } catch { /* private mode */ }
  }, [])
  function toggle() {
    const next = !open
    setOpen(next)
    try { localStorage.setItem('kzora-pricing-guide', next ? 'open' : 'closed') } catch { /* private mode */ }
  }
  return (
    <section className="rounded-2xl border border-outline-variant/40 bg-surface-container-lowest">
      <button type="button" onClick={toggle} className="w-full flex items-center justify-between gap-2 px-4 py-3 text-sm font-arabic font-bold text-on-surface">
        <span className="flex items-center gap-2"><Info size={16} className="text-primary" /> كيف تعمل هذه الصفحة؟</span>
        <ChevronDown size={16} className={`text-secondary transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="px-4 pb-4 flex flex-col gap-2 text-xs font-arabic text-on-surface leading-relaxed">
          <p>
            كل حذاء له سعر بالدولار تكتبه أنت. <b>سعر الدولار</b> هو كم ليرة يساوي الدولار. من الاثنين يُحسب السعر بالليرة الذي يراه الزبون:
            حذاء 15$ والدولار {rate} ليرة ← {lira(15 * rate)} ل.س.
          </p>
          <ol className="list-decimal pr-5 flex flex-col gap-1">
            <li><b>تغيّر سعر الدولار؟</b> اكتب السعر الجديد، اختر «يبقى كما هو»، ثم «معاينة» ثم «تطبيق». تتحدث أسعار الليرة لكل المنتجات معاً.</li>
            <li><b>تريد تغيير سعر مجموعة؟</b> مثلاً كل أحذية 15$ تصبح 16$: اختر «15$» من «المنتجات التي سعرها الآن»، ثم «سعر جديد بالدولار» واكتب 16.</li>
            <li><b>تريد رفع كل الأسعار قليلاً؟</b> اختر «رفع أو تخفيض بنسبة %» واكتب مثلاً 10.</li>
          </ol>
          <p className="text-secondary">
            <b className="text-on-surface">لا تخف من التجربة:</b> لا يتغير أي سعر في المتجر إلا بعد أن ترى المعاينة وتضغط «تطبيق الأسعار» وتوافق.
            وكل تعديل يمكن إرجاعه من «سجل تعديل الأسعار».
          </p>
        </div>
      )}
    </section>
  )
}

function pickFields(p: PriceFields): PriceFields {
  return {
    price_usd: p.price_usd,
    price_syp: p.price_syp,
    discount_price_usd: p.discount_price_usd,
    discount_price_syp: p.discount_price_syp,
  }
}

/** «قبل → بعد», or just the value when unchanged / not computable. */
function Change({ a, b }: { a: string; b: string | null }) {
  if (b === null || a === b) return <span>{a}</span>
  return (
    <span>
      <span className="text-secondary line-through decoration-1">{a}</span>
      <span className="text-secondary mx-1">→</span>
      <b>{b}</b>
    </span>
  )
}
