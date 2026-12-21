export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db, fetchAllRows } from '@/lib/supabase'
import { isMissingTable, type CountHistoryItem } from '@/lib/inventoryCount'

// ─── GET /api/admin/inventory/[id] ───────────────────────────────────────────
// The lines of one saved count, for the history list. Read-only.
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const auth = await authorizeApi(request, 'manage_inventory')
    if ('response' in auth) return auth.response

    const items = await fetchAllRows<CountHistoryItem & { id: string }>(
      (from, to) => db
        .from('inventory_count_items')
        .select('id, product_name, color, size, website_before, pending_qty, expected, counted, difference, website_after')
        .eq('count_id', params.id)
        .order('id')
        .range(from, to)
    ).catch((e) => {
      if (isMissingTable(e)) return []
      throw e
    })

    items.sort((a, b) =>
      a.product_name.localeCompare(b.product_name, 'ar') || a.color.localeCompare(b.color, 'ar') || Number(a.size) - Number(b.size)
    )
    return NextResponse.json({ items })
  } catch (err) {
    console.error('[inventory] detail error:', err)
    return NextResponse.json({ error: 'تعذر تحميل تفاصيل الجرد' }, { status: 500 })
  }
}
