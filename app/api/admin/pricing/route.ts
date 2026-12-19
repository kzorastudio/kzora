export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db, fetchAllRows } from '@/lib/supabase'
import { isMissingTable } from '@/lib/currencySettings'
import { DEFAULT_ROUNDING, pickPrices, type PricingProduct } from '@/lib/pricing'

// ─── GET /api/admin/pricing ───────────────────────────────────────────────────
// Everything the «الأسعار والعملة» page needs. Read only.
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'manage_prices')
    if ('response' in auth) return auth.response

    const [{ data: settingsRow }, { data: categories }, products] = await Promise.all([
      db.from('homepage_settings').select('*').limit(1).maybeSingle(),
      db.from('categories').select('id, name_ar, sort_order').order('sort_order', { ascending: true }),
      fetchAllRows<any>((from, to) =>
        db.from('products')
          .select('id, name, slug, category_id, is_published, price_usd, price_syp, discount_price_usd, discount_price_syp')
          .order('name', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
      ),
    ])

    const s = (settingsRow ?? {}) as Record<string, any>
    const settingsReady = 'show_usd' in s

    const { data: history, error: histErr } = await db
      .from('price_changes')
      .select('id, label, usd_rate, syp_rounding, product_count, skipped_count, created_by_name, created_at')
      .order('created_at', { ascending: false })
      .limit(30)
    const logReady = !isMissingTable(histErr)

    return NextResponse.json({
      ready: settingsReady && logReady,
      settings: {
        show_usd: s.show_usd === true,
        usd_rate: s.usd_rate != null ? Number(s.usd_rate) : null,
        syp_rounding: Number(s.syp_rounding) || DEFAULT_ROUNDING,
      },
      categories: (categories ?? []).map((c: any) => ({ id: c.id, name: (c.name_ar || '').trim() })),
      products: products.map((p): PricingProduct => ({
        id: p.id,
        name: String(p.name || '').trim(),
        slug: p.slug,
        category_id: p.category_id,
        is_published: p.is_published !== false,
        ...pickPrices(p),
      })),
      history: logReady ? history ?? [] : [],
    })
  } catch (err) {
    console.error('[pricing] GET error:', err)
    return NextResponse.json({ error: 'تعذر تحميل صفحة الأسعار' }, { status: 500 })
  }
}
