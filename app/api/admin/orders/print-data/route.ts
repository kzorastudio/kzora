export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as supabaseAdmin } from '@/lib/supabase'

// ─── POST /api/admin/orders/print-data ───────────────────────────────────────────
// Returns full orders (with items) for a set of IDs, for the print-preparation page.
// Requires the print_orders capability. Does NOT change any data.
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'print_orders')
    if ('response' in auth) return auth.response

    const body = await request.json()
    const ids: string[] = Array.isArray(body?.ids) ? body.ids.filter((x: any) => typeof x === 'string') : []
    if (ids.length === 0) {
      return NextResponse.json({ error: 'لم يتم تحديد أي طلبات' }, { status: 400 })
    }

    // In chunks: a whole company's batch can be too long for one URL.
    const orders: any[] = []
    for (let i = 0; i < ids.length; i += 150) {
      const { data, error } = await supabaseAdmin
        .from('orders')
        .select(`
          *,
          items:order_items(
            *,
            product:products(
              id,
              name,
              category_id,
              is_published,
              category:categories(id, name_ar, slug)
            )
          )
        `)
        .in('id', ids.slice(i, i + 150))

      if (error) {
        console.error('Print-data fetch error:', error)
        return NextResponse.json({ error: 'تعذر جلب بيانات الطلبات' }, { status: 500 })
      }
      orders.push(...(data ?? []))
    }
    orders.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())

    return NextResponse.json({ orders })
  } catch (err) {
    console.error('Print-data unexpected error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
