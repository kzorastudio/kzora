export const dynamic = 'force-dynamic'
// A whole-store count writes ~1,350 variants; give it room on Vercel (Hobby max is 60).
export const maxDuration = 60
import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db } from '@/lib/supabase'
import { syncStockStatus } from '@/lib/stock'
import {
  INVENTORY_SQL_FILE,
  expectedOnShelf,
  variantKey,
  websiteAfterCount,
} from '@/lib/inventoryCount'
import {
  inventoryTablesReady,
  loadPendingPieces,
  loadVariantsById,
  pendingByKey,
  type VariantRow,
} from '@/lib/inventoryCountServer'

const MAX_ITEMS = 3000
const MAX_QTY = 100000

interface InItem { variant_id: string; counted: number; expected: number }

interface Line {
  variant_id: string
  product_id: string
  color: string
  size: number
  website_before: number
  pending_qty: number
  expected: number
  counted: number
  difference: number
  website_after: number
}

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n)

// ─── POST /api/admin/inventory/approve ───────────────────────────────────────
// «اعتماد الجرد». For every counted colour + size:
//   website quantity = counted − pieces in unprinted orders
// so the pending orders keep their pieces. Body:
//   { scope_label, note?, items: [{ variant_id, counted, expected }] }
// `expected` is the «المفروض على الرف» the page showed. It is re-computed here;
// if it changed since (an order was printed, or stock was edited by hand), the
// count is refused with code STALE and nothing is written, so the owner looks at
// the new numbers first. New orders and cancellations do not change `expected`
// (they move website and pending by the same amount), so they never block.
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'manage_inventory')
    if ('response' in auth) return auth.response
    const { session } = auth

    const body = await request.json().catch(() => null)
    const scopeLabel = typeof body?.scope_label === 'string' ? body.scope_label.trim().slice(0, 200) : ''
    const note = typeof body?.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 1000) : null
    const rawItems: unknown[] = Array.isArray(body?.items) ? body.items : []
    if (rawItems.length === 0) {
      return NextResponse.json({ error: 'اكتب العدد لمقاس واحد على الأقل' }, { status: 400 })
    }
    if (rawItems.length > MAX_ITEMS) {
      return NextResponse.json({ error: 'عدد المقاسات كبير جداً، اعتمد الجرد على أجزاء' }, { status: 400 })
    }

    // Validate; a repeated variant keeps its last value.
    const byVariant = new Map<string, InItem>()
    for (const r of rawItems as any[]) {
      if (typeof r?.variant_id !== 'string' || !isInt(r?.counted) || !isInt(r?.expected)) {
        return NextResponse.json({ error: 'بيانات الجرد غير صحيحة' }, { status: 400 })
      }
      if (r.counted < 0 || r.counted > MAX_QTY) {
        return NextResponse.json({ error: 'العدد يجب أن يكون صفراً أو أكثر' }, { status: 400 })
      }
      byVariant.set(r.variant_id, { variant_id: r.variant_id, counted: r.counted, expected: r.expected })
    }
    const items = Array.from(byVariant.values())

    // Every correction must be logged, so nothing moves before the log table exists.
    if (!(await inventoryTablesReady())) {
      return NextResponse.json(
        { error: `اعتماد الجرد يحتاج تشغيل ملف ${INVENTORY_SQL_FILE} في Supabase أولاً`, code: 'SQL_MISSING' },
        { status: 409 }
      )
    }

    // ── Current numbers ─────────────────────────────────────────────────────────
    // Variants first, then pending orders (see buildCountSheet for why).
    const variants = await loadVariantsById(items.map((i) => i.variant_id))
    const variantMap = new Map(variants.map((v) => [v.id, v]))
    const missing = items.filter((i) => !variantMap.has(i.variant_id)).map((i) => i.variant_id)
    if (missing.length > 0) {
      return NextResponse.json(
        { error: 'بعض المقاسات حُذفت من المنتج بعد فتح الصفحة. اضغط «تحديث الأرقام» ثم اعتمد.', code: 'STALE', stale: missing },
        { status: 409 }
      )
    }
    const productIds = Array.from(new Set(variants.map((v) => v.product_id)))
    const pending = pendingByKey(await loadPendingPieces(productIds))

    const pendingOf = (v: VariantRow) => pending.get(variantKey(v.product_id, v.color, v.size))?.qty ?? 0

    const stale = items.filter((i) => {
      const v = variantMap.get(i.variant_id)!
      return expectedOnShelf(Number(v.quantity ?? 0), pendingOf(v)) !== i.expected
    })
    if (stale.length > 0) {
      return NextResponse.json(
        {
          error: 'تغيّرت أرقام بعض المقاسات منذ فتح الصفحة (طُبع طلب أو عُدّلت الكمية). اضغط «تحديث الأرقام»، راجع المعلَّم، ثم اعتمد.',
          code: 'STALE',
          stale: stale.map((s) => s.variant_id),
        },
        { status: 409 }
      )
    }

    // ── Log first: header AND every planned line are saved before any stock moves,
    // so a crash or timeout in the middle can never change a number without a log.
    const planned: Line[] = items.map((i) => {
      const v = variantMap.get(i.variant_id)!
      const website = Number(v.quantity ?? 0)
      const pend = pendingOf(v)
      const expected = expectedOnShelf(website, pend)
      return {
        variant_id: v.id,
        product_id: v.product_id,
        color: (v.color || '').trim(),
        size: Number(v.size || 0),
        website_before: website,
        pending_qty: pend,
        expected,
        counted: i.counted,
        difference: i.counted - expected,
        website_after: websiteAfterCount(i.counted, pend),
      }
    })
    const totals = (lines: Line[]) => ({
      product_count: new Set(lines.map((l) => l.product_id)).size,
      variant_count: lines.length,
      total_expected: lines.reduce((s, l) => s + l.expected, 0),
      total_counted: lines.reduce((s, l) => s + l.counted, 0),
      total_short: lines.reduce((s, l) => s + Math.max(0, -l.difference), 0),
      total_over: lines.reduce((s, l) => s + Math.max(0, l.difference), 0),
    })

    const { data: header, error: headerErr } = await db
      .from('inventory_counts')
      .insert({
        scope_label: scopeLabel,
        note,
        counted_by_id: session.id,
        counted_by_name: session.name || session.email || null,
        ...totals(planned),
      })
      .select('id')
      .single()
    if (headerErr || !header) {
      console.error('[inventory] header insert error:', headerErr)
      return NextResponse.json({ error: 'تعذر حفظ سجل الجرد، لم يتغير أي رقم' }, { status: 500 })
    }

    const nameOf = new Map<string, string>()
    const pageOf = new Map<string, { slug?: string; category?: string }>()
    {
      const { data: prods } = await db.from('products').select('id, name, slug, categories(slug)').in('id', productIds)
      for (const p of (prods ?? []) as any[]) {
        nameOf.set(p.id, (p.name || '').trim())
        pageOf.set(p.id, { slug: p.slug, category: p.categories?.slug })
      }
    }
    const toRow = (l: Line) => ({
      count_id: header.id,
      product_id: l.product_id,
      variant_id: l.variant_id,
      product_name: nameOf.get(l.product_id) || '—',
      color: l.color,
      size: l.size,
      website_before: l.website_before,
      pending_qty: l.pending_qty,
      expected: l.expected,
      counted: l.counted,
      difference: l.difference,
      website_after: l.website_after,
    })
    for (let i = 0; i < planned.length; i += 500) {
      const { error } = await db.from('inventory_count_items').insert(planned.slice(i, i + 500).map(toRow))
      if (error) {
        console.error('[inventory] items insert error:', error)
        await db.from('inventory_counts').delete().eq('id', header.id) // cascades to the lines
        return NextResponse.json({ error: 'تعذر حفظ سجل الجرد، لم يتغير أي رقم' }, { status: 500 })
      }
    }

    // ── Apply: compare-and-set per variant ──────────────────────────────────────
    // Each write lands only if the quantity is still the one just read, so an
    // order placed at the same moment is never overwritten. On a clash the
    // variant and its pending pieces are read again and the write is retried;
    // if its shelf number moved meanwhile, it is left alone (skipped).
    const applyLine = async (line: Line): Promise<Line | null> => {
      let cur = line
      for (let attempt = 0; attempt < 5; attempt++) {
        if (cur.website_after === cur.website_before) return cur
        const { data: updated, error: upErr } = await db
          .from('product_variants')
          .update({ quantity: cur.website_after })
          .eq('id', cur.variant_id)
          .eq('quantity', cur.website_before)
          .select('id')
        if (!upErr && updated && updated.length > 0) return cur
        const [fresh] = await loadVariantsById([cur.variant_id])
        if (!fresh) return null
        const freshPending = pendingByKey(await loadPendingPieces([fresh.product_id]))
        const website = Number(fresh.quantity ?? 0)
        const pend = freshPending.get(variantKey(fresh.product_id, fresh.color, fresh.size))?.qty ?? 0
        if (expectedOnShelf(website, pend) !== cur.expected) return null
        cur = { ...cur, website_before: website, pending_qty: pend, website_after: websiteAfterCount(cur.counted, pend) }
      }
      return null
    }

    const applied: Line[] = []
    const skipped: string[] = []
    const retried: Line[] = []
    const touchedProducts = new Set<string>()
    const CONCURRENCY = 8
    for (let i = 0; i < planned.length; i += CONCURRENCY) {
      const slice = planned.slice(i, i + CONCURRENCY)
      const results = await Promise.all(slice.map(applyLine))
      results.forEach((res, k) => {
        const orig = slice[k]
        if (!res) { skipped.push(orig.variant_id); return }
        applied.push(res)
        if (res.website_after !== orig.website_before) touchedProducts.add(res.product_id)
        if (res.website_before !== orig.website_before || res.pending_qty !== orig.pending_qty) retried.push(res)
      })
    }

    // ── Make the log match what actually happened ───────────────────────────────
    let logWarning: string | null = null
    if (skipped.length > 0) {
      for (let i = 0; i < skipped.length; i += 200) {
        await db.from('inventory_count_items').delete().eq('count_id', header.id).in('variant_id', skipped.slice(i, i + 200))
      }
    }
    for (const r of retried) {
      const { error } = await db
        .from('inventory_count_items')
        .update({ website_before: r.website_before, pending_qty: r.pending_qty, website_after: r.website_after })
        .eq('count_id', header.id)
        .eq('variant_id', r.variant_id)
      if (error) logWarning = 'تم تصحيح الكميات، لكن تعذر تحديث بعض تفاصيل السجل'
    }

    if (applied.length === 0) {
      await db.from('inventory_counts').delete().eq('id', header.id)
      return NextResponse.json(
        { error: 'لم يُعتمد أي مقاس: تغيّرت الأرقام أثناء الحفظ. اضغط «تحديث الأرقام» ثم حاول مجدداً.', code: 'STALE', stale: skipped },
        { status: 409 }
      )
    }
    if (skipped.length > 0) {
      await db.from('inventory_counts').update(totals(applied)).eq('id', header.id)
    }

    // ── Stock status (in_stock / low_stock / out_of_stock → is_sold_out) ────────
    // syncStockStatus reads variants without pagination (PostgREST caps at 1000
    // rows), so it is called a few products at a time.
    const touched = Array.from(touchedProducts)
    for (let i = 0; i < touched.length; i += 5) {
      await syncStockStatus(touched.slice(i, i + 5))
    }
    for (const pid of touched) {
      const pg = pageOf.get(pid)
      if (pg?.slug) revalidatePath(`/product/${pg.slug}`)
      if (pg?.category) revalidatePath(`/category/${pg.category}`)
    }
    if (touched.length > 0) {
      revalidatePath('/')
      revalidatePath('/products')
    }

    return NextResponse.json({
      success: true,
      count_id: header.id,
      applied: applied.length,
      changed: applied.filter((l) => l.website_after !== l.website_before).length,
      skipped,
      warning: logWarning,
    })
  } catch (err) {
    console.error('[inventory] approve error:', err)
    return NextResponse.json({ error: 'حدث خطأ غير متوقع أثناء اعتماد الجرد' }, { status: 500 })
  }
}
