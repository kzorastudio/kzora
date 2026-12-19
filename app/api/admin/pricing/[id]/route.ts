export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db } from '@/lib/supabase'

// ─── GET /api/admin/pricing/[id] ──────────────────────────────────────────────
// One logged price change with its per-product before/after. Read only.
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const auth = await authorizeApi(request, 'manage_prices')
    if ('response' in auth) return auth.response

    const { data, error } = await db.from('price_changes').select('items').eq('id', params.id).maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'غير موجود' }, { status: 404 })
    return NextResponse.json({ items: data.items ?? [] })
  } catch (err) {
    console.error('[pricing] detail error:', err)
    return NextResponse.json({ error: 'تعذر تحميل التفاصيل' }, { status: 500 })
  }
}
