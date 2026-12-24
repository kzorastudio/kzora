export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db, fetchAllRows } from '@/lib/supabase'
import { NO_COMPANY, isReadyOrder } from '@/lib/shippingBatches'
import { getReadyMode, transferReady } from '@/lib/shippingBatchesServer'

// ─── GET /api/admin/shipping-batches/ready?company=kadmous&include_unconfirmed=1 ──
// Ids of every order of one company that is ready to send (the owner's choice:
// confirmed / + manual orders / all) and never printed, from any day. With
// include_unconfirmed, every unprinted order. Printed orders are never returned, so a batch never repeats a receipt.
// With transferred=1, only the orders marked «تم التحويل للشحن»; otherwise those are
// left out, so orders that arrived after the transfer never mix with them.
// Read-only: the print page marks them printed only after the admin confirms.
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'print_orders')
    if ('response' in auth) return auth.response

    const { searchParams } = new URL(request.url)
    const company = searchParams.get('company')?.trim()
    if (!company) return NextResponse.json({ error: 'الشركة مطلوبة' }, { status: 400 })
    // «ضمّ غير المؤكدة أيضاً» = every unprinted order; otherwise the owner's choice.
    const includeAll = searchParams.get('include_unconfirmed') === '1'
    const onlyTransferred = searchParams.get('transferred') === '1'
    const { mode } = await getReadyMode()
    const canTransfer = await transferReady()
    if (onlyTransferred && !canTransfer) return NextResponse.json({ ids: [] })

    // Same grouping as the cards (companyOf): no saved company = NO_COMPANY.
    const rows = await fetchAllRows<{ id: string; status: string; is_reservation: boolean | null; created_by_admin_id: string | null }>((from, to) => {
      let q = db
        .from('orders')
        .select('id, status, is_reservation, created_by_admin_id')
        .eq('printed', false)
      q = company === NO_COMPANY
        ? q.or('shipping_company.is.null,shipping_company.eq.')
        : q.eq('shipping_company', company)
      if (canTransfer) q = onlyTransferred ? q.not('transferred_at', 'is', null) : q.is('transferred_at', null)
      return q
        .in('status', ['confirmed', 'pending'])
        .order('created_at', { ascending: true })
        .order('id')
        .range(from, to)
    })

    const ids = rows
      .filter((r) => !r.is_reservation && (onlyTransferred || includeAll || isReadyOrder(r, mode)))
      .map((r) => r.id)
    return NextResponse.json({ ids })
  } catch (err) {
    console.error('Shipping batches ready error:', err)
    return NextResponse.json({ error: 'تعذر جلب الطلبات الجاهزة' }, { status: 500 })
  }
}
