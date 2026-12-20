export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db, fetchAllRows } from '@/lib/supabase'
import { NO_COMPANY } from '@/lib/shippingBatches'

// ─── GET /api/admin/shipping-batches/ready?company=kadmous&include_unconfirmed=1 ──
// Ids of every order of one company that is ready to send: confirmed and never
// printed, from today or any older day. With include_unconfirmed, pending orders
// too. Printed orders are never returned, so a batch never repeats a receipt.
// Read-only: the print page marks them printed only after the admin confirms.
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'print_orders')
    if ('response' in auth) return auth.response

    const { searchParams } = new URL(request.url)
    const company = searchParams.get('company')?.trim()
    if (!company) return NextResponse.json({ error: 'الشركة مطلوبة' }, { status: 400 })
    const statuses = searchParams.get('include_unconfirmed') === '1' ? ['confirmed', 'pending'] : ['confirmed']

    // Same grouping as the cards (companyOf): no saved company = NO_COMPANY.
    const rows = await fetchAllRows<{ id: string; is_reservation: boolean | null }>((from, to) => {
      let q = db
        .from('orders')
        .select('id, is_reservation')
        .eq('printed', false)
      q = company === NO_COMPANY
        ? q.or('shipping_company.is.null,shipping_company.eq.')
        : q.eq('shipping_company', company)
      return q
        .in('status', statuses)
        .order('created_at', { ascending: true })
        .order('id')
        .range(from, to)
    })

    return NextResponse.json({ ids: rows.filter((r) => !r.is_reservation).map((r) => r.id) })
  } catch (err) {
    console.error('Shipping batches ready error:', err)
    return NextResponse.json({ error: 'تعذر جلب الطلبات الجاهزة' }, { status: 500 })
  }
}
