'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Image from 'next/image'
import toast from 'react-hot-toast'
import { ChevronDown, ClipboardCheck, History, Info, Loader2, RefreshCw } from 'lucide-react'
import AdminHeader from '@/components/admin/AdminHeader'
import { mediaUrl } from '@/lib/cloudinaryUrl'
import { formatBatchDate } from '@/lib/shippingBatches'
import {
  INVENTORY_SQL_FILE,
  websiteAfterCount,
  type CountHistoryItem,
  type CountHistoryRow,
  type CountProduct,
  type CountSheet,
} from '@/lib/inventoryCount'

interface Overview {
  ready: boolean
  categories: { id: string; name: string }[]
  products: { id: string; name: string; category_id: string | null; is_published: boolean; image: string | null }[]
  history: CountHistoryRow[]
}

/** Typed counts survive a refresh of the page while counting, for one day only
 *  (an old forgotten draft must not be approved as today's count). */
const DRAFT_KEY = 'kzora_inventory_draft'
const DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000

/**
 * One typed count. `basis` is the «المفروض على الرف» shown when it was typed: if a
 * refresh later shows a different number (an order was printed meanwhile), the
 * count no longer fits it and must be typed again before it can be approved.
 */
type Entry = { value: string; basis: number }
type Draft = Record<string, Entry>

function readDraft(): Draft {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}')
    if (!d || typeof d.saved_at !== 'number' || Date.now() - d.saved_at > DRAFT_MAX_AGE_MS) return {}
    const out: Draft = {}
    for (const [id, e] of Object.entries(d.counts ?? {})) {
      const x = e as Partial<Entry>
      if (typeof x?.value === 'string' && typeof x?.basis === 'number') out[id] = { value: x.value, basis: x.basis }
    }
    return out
  } catch { return {} }
}

const ALL = '__all__'

/** Order of the products in the picker and the sheet. The API sends newest first. */
type SortOrder = 'newest' | 'oldest'
const SORT_KEY = 'kzora-inventory-sort'

/** «18/12» and «2:04 ص» — the day over the time, narrow enough for a phone. */
function shortDate(iso: string): { day: string; time: string } {
  const d = new Date(iso)
  const day = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', timeZone: 'Asia/Damascus' })
  const time = d.toLocaleTimeString('ar-SY-u-nu-latn', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Damascus' })
  return { day, time }
}

export default function InventoryPage() {
  const [data, setData] = useState<Overview | null>(null)
  const [loading, setLoading] = useState(true)
  const [category, setCategory] = useState<string>('')
  const [product, setProduct] = useState<string>('')
  const [sort, setSort] = useState<SortOrder>('newest')
  const [sheet, setSheet] = useState<CountSheet | null>(null)
  const [scopeLabel, setScopeLabel] = useState('')
  const [lastQuery, setLastQuery] = useState('')
  const [sheetLoading, setSheetLoading] = useState(false)
  const [counts, setCounts] = useState<Draft>({})
  const [stale, setStale] = useState<Set<string>>(new Set())
  const [note, setNote] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [openCount, setOpenCount] = useState<string | null>(null)
  const [countItems, setCountItems] = useState<Record<string, CountHistoryItem[]>>({})

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/inventory?t=${Date.now()}`, { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setData(await res.json())
    } catch {
      toast.error('تعذر تحميل صفحة الجرد')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])
  // Restore the draft once; the save effect skips until then, so restoring
  // neither wipes the stored draft nor renews its age.
  const restored = useRef<Draft | null>(null)
  const firstSave = useRef(true)
  useEffect(() => { restored.current = readDraft(); setCounts(restored.current) }, [])
  useEffect(() => {
    if (firstSave.current) { firstSave.current = false; return } // initial empty state
    if (counts === restored.current) return                       // the restore itself
    try {
      if (Object.keys(counts).length === 0) localStorage.removeItem(DRAFT_KEY)
      else localStorage.setItem(DRAFT_KEY, JSON.stringify({ saved_at: Date.now(), counts }))
    } catch { /* private mode */ }
  }, [counts])

  // The chosen order is remembered on this device.
  useEffect(() => {
    try { if (localStorage.getItem(SORT_KEY) === 'oldest') setSort('oldest') } catch { /* private mode */ }
  }, [])
  function changeSort(next: SortOrder) {
    setSort(next)
    try { localStorage.setItem(SORT_KEY, next) } catch { /* private mode */ }
  }

  const productsInCategory = useMemo(() => {
    const list = (data?.products ?? []).filter((p) => !category || category === ALL || p.category_id === category)
    return sort === 'oldest' ? list.reverse() : list
  }, [data, category, sort])

  const pickedProduct = product ? data?.products.find((p) => p.id === product) : undefined

  const sheetProducts = useMemo(() => {
    const list = sheet?.products ?? []
    return sort === 'oldest' ? [...list].reverse() : list
  }, [sheet, sort])

  async function fetchSheet(query: string, label: string, keepStale = false) {
    setSheetLoading(true)
    try {
      const res = await fetch(`/api/admin/inventory/sheet?${query}&t=${Date.now()}`, { cache: 'no-store' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'تعذر حساب أرقام الجرد')
      setSheet(d)
      setScopeLabel(label)
      setLastQuery(query)
      if (!keepStale) setStale(new Set())
      setConfirming(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر حساب أرقام الجرد')
    } finally {
      setSheetLoading(false)
    }
  }

  function showSheet() {
    if (product) {
      const p = data?.products.find((x) => x.id === product)
      fetchSheet(`product=${encodeURIComponent(product)}`, p?.name ?? 'منتج')
    } else if (category === ALL) {
      fetchSheet('all=1', 'كل المنتجات')
    } else if (category) {
      const c = data?.categories.find((x) => x.id === category)
      fetchSheet(`category=${encodeURIComponent(category)}`, `قسم ${c?.name ?? ''}`.trim())
    } else {
      toast('اختر قسماً أو منتجاً أولاً', { icon: 'ℹ️' })
    }
  }

  // Rows the owner typed a number for, in the products currently shown.
  const entered = useMemo(() => {
    const out: { product: CountProduct; v: CountProduct['variants'][number]; counted: number }[] = []
    for (const p of sheet?.products ?? []) {
      for (const v of p.variants) {
        const e = counts[v.variant_id]
        if (!e || e.value.trim() === '' || e.basis !== v.expected) continue
        const n = Number(e.value)
        if (!Number.isInteger(n) || n < 0) continue
        out.push({ product: p, v, counted: n })
      }
    }
    return out
  }, [sheet, counts])

  const summary = useMemo(() => {
    let match = 0, short = 0, over = 0, shortPieces = 0, overPieces = 0
    for (const e of entered) {
      const d = e.counted - e.v.expected
      if (d === 0) match++
      else if (d < 0) { short++; shortPieces += -d }
      else { over++; overPieces += d }
    }
    return { match, short, over, shortPieces, overPieces }
  }, [entered])

  // Counts typed against an older «المفروض» (see Entry): left out until re-typed.
  const outdatedCount = useMemo(() => {
    let n = 0
    for (const p of sheet?.products ?? []) for (const v of p.variants) {
      const e = counts[v.variant_id]
      if (e && e.value.trim() !== '' && e.basis !== v.expected) n++
    }
    return n
  }, [sheet, counts])

  function setCount(id: string, value: string, basis: number) {
    const clean = value.replace(/[^\d٠-٩]/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    setCounts((c) => {
      const next = { ...c }
      if (clean === '') delete next[id]
      else next[id] = { value: clean, basis }
      return next
    })
  }

  function clearShown() {
    if (!sheet) return
    if (!confirm('مسح كل الأرقام التي كتبتها في هذه الصفحة؟')) return
    setCounts((c) => {
      const next = { ...c }
      for (const p of sheet.products) for (const v of p.variants) delete next[v.variant_id]
      return next
    })
    setConfirming(false)
  }

  async function approve() {
    if (!sheet || entered.length === 0) return
    setSaving(true)
    try {
      const res = await fetch('/api/admin/inventory/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope_label: scopeLabel,
          note,
          items: entered.map((e) => ({ variant_id: e.v.variant_id, counted: e.counted, expected: e.v.expected })),
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (res.status === 409 && d.code === 'STALE') {
        toast.error(d.error, { duration: 7000 })
        setStale(new Set<string>(d.stale ?? []))
        await fetchSheet(lastQuery, scopeLabel, true)
        return
      }
      if (!res.ok) throw new Error(d.error || 'تعذر اعتماد الجرد')

      toast.success(`تم اعتماد الجرد: ${d.applied} مقاس، تغيّر رقم الموقع في ${d.changed}`)
      if (d.warning) toast.error(d.warning, { duration: 7000 })
      if (d.skipped?.length) toast.error(`${d.skipped.length} مقاس لم يُعتمد لأن أرقامه تغيّرت أثناء الحفظ. راجعه واعتمده مجدداً.`, { duration: 8000 })
      // Drop the typed numbers that were applied; keep the skipped ones.
      const skipped = new Set<string>(d.skipped ?? [])
      setCounts((c) => {
        const next = { ...c }
        for (const e of entered) if (!skipped.has(e.v.variant_id)) delete next[e.v.variant_id]
        return next
      })
      setStale(skipped)
      setNote('')
      await Promise.all([fetchSheet(lastQuery, scopeLabel, true), load()])
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر اعتماد الجرد')
    } finally {
      setSaving(false)
      setConfirming(false)
    }
  }

  async function toggleCount(id: string) {
    if (openCount === id) { setOpenCount(null); return }
    setOpenCount(id)
    if (countItems[id]) return
    try {
      const res = await fetch(`/api/admin/inventory/${id}?t=${Date.now()}`, { cache: 'no-store' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error)
      setCountItems((m) => ({ ...m, [id]: d.items ?? [] }))
    } catch {
      toast.error('تعذر تحميل تفاصيل الجرد')
    }
  }

  const loadedAt = sheet ? new Date(sheet.loaded_at) : null

  return (
    <div className="flex flex-col min-h-screen" dir="rtl">
      <AdminHeader />

      <div className="flex-1 p-4 md:p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-arabic font-semibold text-on-surface">الجرد</h1>
            <p className="text-xs font-arabic text-secondary mt-0.5">
              عدّ الأحذية على الرف، واكتب العدد، فيتصحّح رقم الموقع. الطلبات التي لم تُطبع تُحسب لك وحدها.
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

        {data && !data.ready && (
          <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs font-arabic text-amber-900 leading-relaxed">
            «اعتماد الجرد» وسجل الجرد يحتاجان تشغيل ملف <span dir="ltr">{INVENTORY_SQL_FILE}</span> مرة واحدة في Supabase.
            المقارنة تعمل الآن بدونه، لكن لا يمكن تصحيح الكميات حتى يُشغَّل.
          </div>
        )}

        {!data && loading && (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="animate-spin text-primary" size={28} />
          </div>
        )}

        {/* Picker */}
        {data && (
          <div className="bg-surface-container-lowest rounded-2xl shadow-ambient p-5 flex flex-col gap-3">
            <h2 className="text-sm font-arabic font-bold text-on-surface">ماذا ستعدّ الآن؟</h2>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_auto] gap-3 items-end">
              <label className="flex flex-col gap-1 text-xs font-arabic text-secondary">
                القسم
                <select
                  value={category}
                  onChange={(e) => { setCategory(e.target.value); setProduct('') }}
                  className="px-3 py-2.5 rounded-xl bg-surface-container text-sm text-on-surface outline-none"
                >
                  <option value="">اختر قسماً</option>
                  {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  <option value={ALL}>كل المنتجات</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-arabic text-secondary">
                ترتيب المنتجات
                <select
                  value={sort}
                  onChange={(e) => changeSort(e.target.value as SortOrder)}
                  className="px-3 py-2.5 rounded-xl bg-surface-container text-sm text-on-surface outline-none"
                >
                  <option value="newest">الأحدث أولاً</option>
                  <option value="oldest">الأقدم أولاً</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-arabic text-secondary">
                المنتج
                <span className="flex items-center gap-2">
                  {pickedProduct && <ProductThumb image={pickedProduct.image} name={pickedProduct.name} />}
                  <select
                    value={product}
                    onChange={(e) => setProduct(e.target.value)}
                    className="flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-surface-container text-sm text-on-surface outline-none"
                  >
                    <option value="">{category ? 'كل منتجات القسم' : 'أو اختر منتجاً واحداً'}</option>
                    {productsInCategory.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}{p.is_published ? '' : ' (مخفي)'}</option>
                    ))}
                  </select>
                </span>
              </label>
              <button
                onClick={showSheet}
                disabled={sheetLoading || (!category && !product)}
                className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-primary text-white text-sm font-arabic font-bold hover:bg-primary/90 transition disabled:opacity-50"
              >
                {sheetLoading ? <Loader2 size={16} className="animate-spin" /> : <ClipboardCheck size={16} />}
                اعرض للعدّ
              </button>
            </div>
            <p className="text-[11px] font-arabic text-secondary leading-relaxed">
              اضغط «اعرض للعدّ» وأنت عند الرف، قبل أن تبدأ العدّ مباشرة، ولا تطبع طلبات أثناء العدّ.
              الأفضل أن تعدّ قسماً قسماً.
            </p>
          </div>
        )}

        {/* Sheet */}
        {sheet && (
          <section className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-base font-arabic font-bold text-on-surface flex-1">
                تعدّ الآن: {scopeLabel}
                <span className="text-xs font-normal text-secondary mr-2">
                  الأرقام محسوبة {loadedAt ? formatBatchDate(loadedAt.toISOString()) : ''}
                </span>
              </h2>
              <button
                onClick={() => fetchSheet(lastQuery, scopeLabel, true)}
                disabled={sheetLoading}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-container text-xs font-arabic font-bold text-on-surface hover:bg-surface-container-high transition disabled:opacity-60"
              >
                <RefreshCw size={13} className={sheetLoading ? 'animate-spin' : ''} /> تحديث الأرقام
              </button>
              <button
                onClick={clearShown}
                className="px-3 py-1.5 rounded-lg bg-surface-container text-xs font-arabic font-bold text-on-surface hover:bg-surface-container-high transition"
              >
                مسح الأرقام
              </button>
            </div>
            <p className="-mt-2 text-[11px] font-arabic text-secondary leading-relaxed">
              اكتب في خانة «العدد على الرف» كم قطعة تراها فعلاً. المقاس الذي تتركه فارغاً لا يتغيّر (الفارغ ليس صفراً).
              <b className="text-on-surface"> المفروض على الرف</b> = رقم الموقع + القطع في طلبات لم تُطبع بعد.
            </p>

            {sheet.products.length === 0 && (
              <p className="text-sm font-arabic text-secondary bg-surface-container-lowest rounded-2xl shadow-ambient p-5">
                لا توجد منتجات في هذا الاختيار.
              </p>
            )}

            {sheetProducts.map((p) => (
              <ProductCountCard
                key={p.id}
                product={p}
                counts={counts}
                stale={stale}
                onChange={setCount}
              />
            ))}
          </section>
        )}

        {/* Summary + approve */}
        {sheet && sheet.products.length > 0 && (
          <div className="sticky bottom-3 z-10 bg-surface-container-lowest rounded-2xl shadow-ambient border border-outline-variant/40 p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm font-arabic text-on-surface">
              <span>عددت: <b>{entered.length}</b> مقاس</span>
              <span className="text-green-700">✅ مطابق: <b>{summary.match}</b></span>
              <span className="text-red-700">❌ ناقص: <b>{summary.short}</b> مقاس ({summary.shortPieces} قطعة)</span>
              <span className="text-amber-700">زائد: <b>{summary.over}</b> مقاس ({summary.overPieces} قطعة)</span>
              {outdatedCount > 0 && <span className="text-amber-800">تغيّر المفروض بعد كتابة العدد: {outdatedCount} مقاس (أعد كتابته)</span>}
            </div>

            {!confirming ? (
              <div className="flex flex-wrap items-center gap-3">
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="ملاحظة (اختياري)"
                  maxLength={1000}
                  className="flex-1 min-w-[180px] px-3 py-2 rounded-xl bg-surface-container text-sm font-arabic text-on-surface outline-none"
                />
                <button
                  onClick={() => setConfirming(true)}
                  disabled={!data?.ready || entered.length === 0 || saving || sheetLoading}
                  title={!data?.ready ? `يحتاج تشغيل ملف ${INVENTORY_SQL_FILE}` : undefined}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary text-white text-sm font-arabic font-bold hover:bg-primary/90 transition disabled:opacity-50"
                >
                  <ClipboardCheck size={16} /> اعتمد الجرد وصحّح الأرقام
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2 p-3 rounded-xl bg-surface-container text-sm font-arabic text-on-surface">
                <p className="leading-relaxed">
                  <b>متأكد؟</b> سيتغيّر رقم الموقع لـ <b>{entered.filter((e) => websiteAfterCount(e.counted, e.v.pending) !== e.v.website).length}</b> مقاس
                  حسب ما عددته (العدد على الرف − القطع في طلبات لم تُطبع).
                  <span className="block text-xs text-secondary mt-0.5">الطلبات التي لم تُطبع لا تتأثر، والمقاسات التي تركتها فارغة لا تتغيّر. كل شيء يُحفظ في «سجل الجرد».</span>
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={approve}
                    disabled={saving}
                    className="flex items-center gap-2 px-5 py-2 rounded-xl bg-primary text-white text-sm font-bold hover:bg-primary/90 transition disabled:opacity-50"
                  >
                    {saving && <Loader2 size={15} className="animate-spin" />} نعم، اعتمد
                  </button>
                  <button
                    onClick={() => setConfirming(false)}
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-surface-container-high text-sm font-bold transition disabled:opacity-50"
                  >
                    رجوع
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* History */}
        {data?.ready && (
          <Fold title={<><History size={17} className="text-secondary" /> سجل الجرد ({data.history.length})</>}>
            {data.history.length === 0 ? (
              <p className="text-sm font-arabic text-secondary">
                لا يوجد جرد معتمد بعد. أول اعتماد يُحفظ هنا.
              </p>
            ) : (
              <div className="overflow-x-auto -mx-2 sm:-mx-4">
                <table className="w-full text-sm font-arabic">
                  <thead>
                    <tr className="text-xs text-secondary border-b border-outline-variant/40">
                      <th className="text-right font-medium px-2 sm:px-3 py-3">التاريخ</th>
                      <th className="text-right font-medium px-2 sm:px-3 py-3 min-w-[100px]">ماذا جُرد</th>
                      <th className="text-right font-medium px-2 sm:px-3 py-3 hidden lg:table-cell">المقاسات</th>
                      <th className="text-right font-medium px-2 sm:px-3 py-3 hidden lg:table-cell">المفروض</th>
                      <th className="text-right font-medium px-2 sm:px-3 py-3 hidden lg:table-cell">المعدود</th>
                      <th className="text-right font-medium px-2 sm:px-3 py-3">النقص</th>
                      <th className="text-right font-medium px-2 sm:px-3 py-3">الزيادة</th>
                      <th className="text-right font-medium px-2 sm:px-3 py-3 hidden md:table-cell">من</th>
                      <th className="px-2 sm:px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/20">
                    {data.history.map((h) => (
                      <Fragment key={h.id}>
                        <tr className="text-on-surface">
                          <td className="px-2 sm:px-3 py-3 whitespace-nowrap">
                            {shortDate(h.created_at).day}
                            <span className="block text-[11px] text-secondary">{shortDate(h.created_at).time}</span>
                          </td>
                          <td className="px-2 sm:px-4 py-3">
                            {h.scope_label || '—'}
                            {h.note && <div className="text-[11px] text-secondary">{h.note}</div>}
                          </td>
                          <td className="px-2 sm:px-3 py-3 hidden lg:table-cell">{h.variant_count}</td>
                          <td className="px-2 sm:px-3 py-3 hidden lg:table-cell">{h.total_expected}</td>
                          <td className="px-2 sm:px-3 py-3 hidden lg:table-cell">{h.total_counted}</td>
                          <td className="px-2 sm:px-4 py-3">
                            {h.total_short > 0
                              ? <span className="inline-block rounded-lg px-2 py-0.5 text-xs font-bold bg-red-50 text-red-700 border border-red-200">{h.total_short}</span>
                              : <span className="text-secondary">0</span>}
                          </td>
                          <td className="px-2 sm:px-4 py-3">{h.total_over > 0 ? <span className="font-bold text-amber-700">{h.total_over}</span> : <span className="text-secondary">0</span>}</td>
                          <td className="px-2 sm:px-3 py-3 whitespace-nowrap text-secondary hidden md:table-cell">{h.counted_by_name || '—'}</td>
                          <td className="px-2 sm:px-4 py-3 whitespace-nowrap">
                            <button
                              onClick={() => toggleCount(h.id)}
                              className="px-3 py-1.5 rounded-lg bg-surface-container text-xs font-bold hover:bg-surface-container-high transition"
                            >
                              {openCount === h.id ? 'إخفاء' : 'تفاصيل'}
                            </button>
                          </td>
                        </tr>
                        {openCount === h.id && (
                          <tr>
                            <td colSpan={9} className="px-4 pb-4">
                              <HistoryDetails items={countItems[h.id]} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Fold>
        )}
      </div>
    </div>
  )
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
    try { if (localStorage.getItem('kzora-inventory-guide') === 'open') setOpen(true) } catch { /* private mode */ }
  }, [])
  function toggle() {
    const next = !open
    setOpen(next)
    try { localStorage.setItem('kzora-inventory-guide', next ? 'open' : 'closed') } catch { /* private mode */ }
  }
  return (
    <section className="rounded-2xl border border-outline-variant/40 bg-surface-container-lowest px-4 py-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs font-arabic">
        <Step n={1}>اختر القسم واضغط «اعرض للعدّ»</Step>
        <span className="text-secondary">←</span>
        <Step n={2}>عدّ الرف واكتب العدد</Step>
        <span className="text-secondary">←</span>
        <Step n={3}>اضغط «اعتمد الجرد»</Step>
        <button type="button" onClick={toggle} className="mr-auto flex items-center gap-1 text-secondary hover:text-on-surface">
          <Info size={14} /> {open ? 'إخفاء الشرح' : 'شرح مفصل'}
        </button>
      </div>
      {open && (
        <div className="pt-2 border-t border-outline-variant/30 flex flex-col gap-2 text-xs font-arabic text-on-surface leading-relaxed">
          <ol className="list-decimal pr-5 flex flex-col gap-1">
            <li>
              <b>قبل العدّ مباشرة:</b> اختر القسم (أو منتجاً واحداً) واضغط «اعرض للعدّ». لا تطبع طلبات أثناء العدّ.
            </li>
            <li>
              <b>العدّ:</b> لكل لون ومقاس اكتب كم قطعة تراها على الرف. الصفحة تعمل على الهاتف، فتستطيع العدّ والهاتف في يدك.
              المقاس الذي لا تكتب له عدداً لا يتغيّر، لأن الفارغ ليس صفراً.
            </li>
            <li>
              <b>النتيجة:</b> بجانب كل مقاس ترى «مطابق» أو «ينقص» أو «زائد»، ورقم الموقع الجديد.
              <b> المفروض على الرف</b> = رقم الموقع + القطع المحجوزة في طلبات لم تُطبع بعد، لأن هذه القطع ما زالت على الرف.
            </li>
            <li>
              <b>الاعتماد:</b> «اعتمد الجرد» يصحّح رقم الموقع ليصبح «العدد على الرف − القطع في طلبات لم تُطبع». الطلبات نفسها لا تتأثر، وكل جرد يُحفظ في «سجل الجرد» مع التفاصيل.
            </li>
            <li>
              <b>طلب سلّمته باليد بدون طباعة؟</b> يبقى محسوباً على الرف حتى يُطبع أو تغيّر حالته إلى «تم الشحن» أو «تم التسليم». أغلق هذه الطلبات قبل الجرد.
            </li>
          </ol>
          <p className="text-secondary">
            أغلقت الصفحة أثناء العدّ؟ الأرقام التي كتبتها تبقى محفوظة على هذا الجهاز ليوم واحد.
          </p>
        </div>
      )}
    </section>
  )
}

/** The model's photo beside its name, so the right shoe is counted. */
function ProductThumb({ image, name, large }: { image: string | null; name: string; large?: boolean }) {
  const px = large ? 80 : 44
  return (
    <span
      className={`${large ? 'h-20 w-20' : 'h-11 w-11'} shrink-0 rounded-xl overflow-hidden bg-surface-container flex items-center justify-center`}
    >
      {image
        ? <Image src={mediaUrl(image)} alt={name} width={px} height={px} className="h-full w-full object-cover" />
        : <span className="text-xs text-secondary">—</span>}
    </span>
  )
}

function ResultBadge({ diff }: { diff: number }) {
  if (diff === 0) return <span className="text-green-700 font-bold whitespace-nowrap">✅ مطابق</span>
  if (diff < 0) return <span className="inline-block whitespace-nowrap rounded-lg px-2 py-0.5 text-xs font-bold bg-red-50 text-red-700 border border-red-200">❌ ينقص {-diff}</span>
  return <span className="inline-block whitespace-nowrap rounded-lg px-2 py-0.5 text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">❌ زائد {diff}</span>
}

function ProductCountCard({
  product,
  counts,
  stale,
  onChange,
}: {
  product: CountProduct
  counts: Draft
  stale: Set<string>
  onChange: (id: string, value: string, basis: number) => void
}) {
  const pendingOrders = Array.from(new Set(product.variants.flatMap((v) => v.pending_orders))).sort()

  return (
    <div className="bg-surface-container-lowest rounded-2xl shadow-ambient p-4 md:p-5 flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <ProductThumb image={product.image} name={product.name} large />
        <h3 className="flex-1 min-w-0 text-sm font-arabic font-bold text-on-surface">
          <bdi>{product.name}</bdi>
        </h3>
      </div>

      {product.variants.length === 0 ? (
        <p className="text-xs font-arabic text-secondary">هذا المنتج بلا ألوان ومقاسات في المخزون، فلا يُجرد هنا.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm font-arabic">
            <thead>
              <tr className="text-xs text-secondary border-b border-outline-variant/40">
                <th className="text-right font-medium px-1.5 sm:px-2 py-2">اللون</th>
                <th className="text-right font-medium px-1.5 sm:px-2 py-2">المقاس</th>
                <th className="text-right font-medium px-1.5 sm:px-2 py-2 hidden sm:table-cell">رقم الموقع</th>
                <th className="text-right font-medium px-1.5 sm:px-2 py-2 hidden sm:table-cell">في طلبات لم تُطبع</th>
                <th className="text-right font-medium px-1.5 sm:px-2 py-2">المفروض<span className="hidden sm:inline"> على الرف</span></th>
                <th className="text-right font-medium px-1.5 sm:px-2 py-2">العدد<span className="hidden sm:inline"> على الرف</span></th>
                <th className="text-right font-medium px-1.5 sm:px-2 py-2">النتيجة</th>
              </tr>
            </thead>
            <tbody>
              {product.variants.map((v, i) => {
                // A thick line where a new colour starts, a thin one between sizes.
                const line = i === 0 ? ''
                  : product.variants[i - 1].color !== v.color ? 'border-t-4 border-on-surface/70'
                  : 'border-t border-outline-variant/20'
                const entry = counts[v.variant_id]
                const raw = entry?.value ?? ''
                const outdated = !!entry && raw !== '' && entry.basis !== v.expected
                const n = raw.trim() === '' || outdated ? null : Number(raw)
                const valid = n !== null && Number.isInteger(n) && n >= 0
                const after = valid ? websiteAfterCount(n!, v.pending) : null
                return (
                  <tr key={v.variant_id} className={`${line} ${stale.has(v.variant_id) || outdated ? 'bg-amber-50' : ''}`}>
                    <td className="px-1.5 sm:px-2 py-2 sm:whitespace-nowrap">{v.color || '—'}</td>
                    <td className="px-1.5 sm:px-2 py-2">{v.size || '—'}</td>
                    <td className={`px-2 py-2 hidden sm:table-cell ${v.website < 0 ? 'text-red-700 font-bold' : ''}`} dir="ltr" style={{ textAlign: 'right' }}>{v.website}</td>
                    <td className="px-2 py-2 hidden sm:table-cell" title={v.pending_orders.join('، ')}>{v.pending || <span className="text-secondary">0</span>}</td>
                    <td className="px-1.5 sm:px-2 py-2">
                      <span className="font-bold" dir="ltr">{v.expected}</span>
                      {/* On a phone the two source columns are hidden: show them here, small. */}
                      <span className="sm:hidden block text-[10px] text-secondary whitespace-nowrap">
                        موقع <span dir="ltr">{v.website}</span> + طلبات {v.pending}
                      </span>
                    </td>
                    <td className="px-2 py-2">
                      <input
                        inputMode="numeric"
                        value={raw}
                        onChange={(e) => onChange(v.variant_id, e.target.value, v.expected)}
                        placeholder="؟"
                        aria-label={`العدد على الرف ${v.color} ${v.size}`}
                        className="w-12 sm:w-20 px-2 py-1.5 rounded-lg bg-surface-container text-sm text-on-surface outline-none focus:ring-2 focus:ring-primary/40"
                      />
                    </td>
                    <td className="px-1.5 sm:px-2 py-2 sm:whitespace-nowrap">
                      {outdated ? (
                        <span className="text-[11px] text-amber-800 leading-snug block">
                          المفروض تغيّر من <span dir="ltr">{entry!.basis}</span> إلى <span dir="ltr">{v.expected}</span>. أعد كتابة العدد.
                        </span>
                      ) : valid ? (
                        <div className="flex flex-col gap-0.5">
                          <ResultBadge diff={n! - v.expected} />
                          {after !== v.website && (
                            <span className="text-[11px] text-secondary leading-tight">رقم الموقع يصبح <span dir="ltr">{after}</span></span>
                          )}
                        </div>
                      ) : (
                        <span className="text-secondary">—</span>
                      )}
                      {stale.has(v.variant_id) && !outdated && <div className="text-[11px] text-amber-800">تغيّر، راجعه</div>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {pendingOrders.length > 0 && (
        <p className="text-[11px] font-arabic text-secondary leading-relaxed">
          طلبات لم تُطبع فيها هذا المنتج: <span dir="ltr">{pendingOrders.join('، ')}</span>
        </p>
      )}
      {product.unmatched.length > 0 && (
        <p className="text-[11px] font-arabic text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 leading-relaxed">
          قطع في طلبات لم تُطبع بلون أو مقاس غير موجود في مخزون المنتج (لا تدخل في الحساب):{' '}
          {product.unmatched.map((u, i) => (
            <span key={i}>{i > 0 && '، '}{u.color || '—'} {u.size || ''} ×{u.quantity} (<span dir="ltr">{u.order_number}</span>)</span>
          ))}
        </p>
      )}
    </div>
  )
}

function HistoryDetails({ items }: { items: CountHistoryItem[] | undefined }) {
  if (!items) {
    return <div className="flex justify-center py-4"><Loader2 className="animate-spin text-primary" size={20} /></div>
  }
  if (items.length === 0) return <p className="text-xs text-secondary py-2">لا توجد تفاصيل.</p>
  return (
    <div className="overflow-x-auto rounded-xl bg-surface-container">
      <table className="w-full text-xs font-arabic">
        <thead>
          <tr className="text-secondary border-b border-outline-variant/40">
            <th className="text-right font-medium px-3 py-2">المنتج</th>
            <th className="text-right font-medium px-3 py-2">اللون</th>
            <th className="text-right font-medium px-3 py-2">المقاس</th>
            <th className="text-right font-medium px-3 py-2">المفروض</th>
            <th className="text-right font-medium px-3 py-2">المعدود</th>
            <th className="text-right font-medium px-3 py-2">الفرق</th>
            <th className="text-right font-medium px-3 py-2">رقم الموقع (قبل ← بعد)</th>
            <th className="text-right font-medium px-3 py-2">غير مطبوع</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-outline-variant/20">
          {items.map((it, i) => (
            <tr key={i} className="text-on-surface">
              <td className="px-3 py-2" dir="auto">{it.product_name}</td>
              <td className="px-3 py-2">{it.color || '—'}</td>
              <td className="px-3 py-2">{Number(it.size) || '—'}</td>
              <td className="px-3 py-2">{it.expected}</td>
              <td className="px-3 py-2">{it.counted}</td>
              <td className="px-3 py-2"><ResultBadge diff={it.difference} /></td>
              <td className="px-3 py-2" dir="ltr" style={{ textAlign: 'right' }}>{it.website_before} → {it.website_after}</td>
              <td className="px-3 py-2">{it.pending_qty}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
