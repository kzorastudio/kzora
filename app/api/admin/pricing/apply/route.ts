export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db } from '@/lib/supabase'
import { isMissingTable } from '@/lib/currencySettings'
import { PRICING_SQL_FILE, pickPrices, samePrices, validPrices, type PriceFields } from '@/lib/pricing'

const MAX_ITEMS = 2000

// ─── POST /api/admin/pricing/apply ────────────────────────────────────────────
// The ONLY place product prices change in bulk, and only when the store owner
// presses «تطبيق» on the preview. Body: { label, usd_rate, syp_rounding,
// items: [{ id, before, after }] }. A product whose prices changed since the
// preview was built (before ≠ now) is skipped, never overwritten. The log row is
// written first so every change can be traced and reversed.
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'manage_prices')
    if ('response' in auth) return auth.response

    const body = await request.json().catch(() => ({}))
    const raw = Array.isArray(body?.items) ? body.items : []
    if (raw.length === 0) return NextResponse.json({ error: 'لا توجد أسعار للتطبيق' }, { status: 400 })
    if (raw.length > MAX_ITEMS) return NextResponse.json({ error: 'عدد المنتجات كبير جداً' }, { status: 400 })

    const items: { id: string; before: PriceFields; after: PriceFields }[] = []
    for (const it of raw) {
      if (typeof it?.id !== 'string' || !it.before || !it.after) {
        return NextResponse.json({ error: 'بيانات غير صحيحة' }, { status: 400 })
      }
      const before = pickPrices(it.before)
      const after = pickPrices(it.after)
      if (!validPrices(after)) return NextResponse.json({ error: 'سعر غير صحيح في أحد المنتجات' }, { status: 400 })
      if (!samePrices(before, after)) items.push({ id: it.id, before, after })
    }
    if (items.length === 0) return NextResponse.json({ error: 'لا يوجد تغيير' }, { status: 400 })

    // The log table must exist: no untraceable bulk change.
    const probe = await db.from('price_changes').select('id').limit(1)
    if (isMissingTable(probe.error)) {
      return NextResponse.json({ error: `يحتاج تشغيل ملف ${PRICING_SQL_FILE} أولاً` }, { status: 409 })
    }

    // Current prices — anything that moved since the preview is skipped.
    const current = new Map<string, { name: string; prices: PriceFields }>()
    const ids = items.map((i) => i.id)
    for (let i = 0; i < ids.length; i += 150) {
      const { data, error } = await db
        .from('products')
        .select('id, name, price_usd, price_syp, discount_price_usd, discount_price_syp')
        .in('id', ids.slice(i, i + 150))
      if (error) throw error
      for (const p of data ?? []) current.set(p.id, { name: String(p.name || '').trim(), prices: pickPrices(p) })
    }
    const toApply = items.filter((i) => {
      const c = current.get(i.id)
      return c && samePrices(c.prices, i.before)
    })
    let skipped = items.length - toApply.length
    if (toApply.length === 0) {
      return NextResponse.json({ error: 'تغيّرت أسعار هذه المنتجات منذ المعاينة. حدّث الصفحة وأعد المعاينة.' }, { status: 409 })
    }

    const rate = Number(body.usd_rate)
    const rounding = Number(body.syp_rounding)
    const { data: log, error: logErr } = await db
      .from('price_changes')
      .insert({
        label: String(body.label || '').slice(0, 200),
        usd_rate: Number.isFinite(rate) && rate > 0 ? rate : null,
        syp_rounding: Number.isFinite(rounding) && rounding > 0 ? rounding : null,
        product_count: toApply.length,
        skipped_count: skipped,
        items: toApply.map((i) => ({ id: i.id, name: current.get(i.id)?.name ?? '', before: i.before, after: i.after })),
        created_by_id: auth.session.id || null,
        created_by_name: auth.session.name || null,
      })
      .select('id')
      .single()
    if (logErr || !log) throw logErr ?? new Error('log insert failed')

    // Each write is guarded by the prices it replaces, so a concurrent edit wins.
    const applied: string[] = []
    for (const i of toApply) {
      const { data, error } = await db
        .from('products')
        .update(i.after)
        .eq('id', i.id)
        .eq('price_usd', i.before.price_usd)
        .eq('price_syp', i.before.price_syp)
        .select('id')
      if (error) console.error('[pricing] update failed', i.id, error)
      if (!error && data && data.length > 0) applied.push(i.id)
    }
    if (applied.length !== toApply.length) {
      skipped += toApply.length - applied.length
      const appliedSet = new Set(applied)
      await db.from('price_changes').update({
        product_count: applied.length,
        skipped_count: skipped,
        items: toApply.filter((i) => appliedSet.has(i.id))
          .map((i) => ({ id: i.id, name: current.get(i.id)?.name ?? '', before: i.before, after: i.after })),
      }).eq('id', log.id)
    }

    revalidatePath('/', 'layout')

    return NextResponse.json({ success: true, applied: applied.length, skipped, log_id: log.id })
  } catch (err) {
    console.error('[pricing] apply error:', err)
    return NextResponse.json({ error: 'تعذر تطبيق الأسعار' }, { status: 500 })
  }
}
