export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db, fetchAllRows } from '@/lib/supabase'
import { loadMainImages } from '@/lib/inventoryCountServer'
import { isMissingTable, type CountHistoryRow } from '@/lib/inventoryCount'

// ─── GET /api/admin/inventory ────────────────────────────────────────────────
// What the «الجرد» page needs to start: categories and products to pick from,
// whether the log tables exist, and the latest counts. Read-only.
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'manage_inventory')
    if ('response' in auth) return auth.response

    const { data: categories } = await db
      .from('categories')
      .select('id, name_ar, sort_order')
      .order('sort_order', { ascending: true })

    const products = await fetchAllRows<{ id: string; name: string; category_id: string | null; is_published: boolean | null }>(
      (from, to) => db
        .from('products')
        .select('id, name, category_id, is_published')
        // Newest first, like the store (listed_at: added, or «وصل حديثاً» turned on).
        .order('listed_at', { ascending: false })
        .order('id')
        .range(from, to)
    )

    const images = await loadMainImages(products.map((p) => p.id))

    const { data: history, error } = await db
      .from('inventory_counts')
      .select('id, scope_label, product_count, variant_count, total_expected, total_counted, total_short, total_over, note, counted_by_name, created_at')
      .order('created_at', { ascending: false })
      .limit(100)
    const ready = !isMissingTable(error)

    return NextResponse.json({
      ready,
      categories: (categories ?? []).map((c) => ({ id: c.id, name: (c.name_ar || '').trim() })),
      products: products.map((p) => ({ id: p.id, name: p.name.trim(), category_id: p.category_id, is_published: p.is_published !== false, image: images.get(p.id) ?? null })),
      history: ready ? ((history ?? []) as CountHistoryRow[]) : [],
    })
  } catch (err) {
    console.error('[inventory] GET error:', err)
    return NextResponse.json({ error: 'تعذر تحميل صفحة الجرد' }, { status: 500 })
  }
}
