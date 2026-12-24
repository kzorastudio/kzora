export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db, fetchAllRows } from '@/lib/supabase'
import { buildCountSheet } from '@/lib/inventoryCountServer'

// ─── GET /api/admin/inventory/sheet?product=<id> | ?category=<id> | ?all=1 ────
// The counting sheet: for every colour + size, the website number, the pieces in
// unprinted orders, and «المفروض على الرف». Read-only.
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'manage_inventory')
    if ('response' in auth) return auth.response

    const sp = request.nextUrl.searchParams
    const productId = sp.get('product')
    const categoryId = sp.get('category')
    const all = sp.get('all') === '1'
    if (!productId && !categoryId && !all) {
      return NextResponse.json({ error: 'اختر قسماً أو منتجاً' }, { status: 400 })
    }

    const products = await fetchAllRows<{ id: string; name: string; category_id: string | null }>(
      (from, to) => {
        let q = db.from('products').select('id, name, category_id')
        if (productId) q = q.eq('id', productId)
        else if (categoryId) q = q.eq('category_id', categoryId)
        // Newest first, the same order as the product picker.
        return q.order('listed_at', { ascending: false }).order('id').range(from, to)
      }
    )

    const sheet = await buildCountSheet(products)
    return NextResponse.json(sheet)
  } catch (err) {
    console.error('[inventory] sheet error:', err)
    return NextResponse.json({ error: 'تعذر حساب أرقام الجرد' }, { status: 500 })
  }
}
