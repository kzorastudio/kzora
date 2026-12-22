import { requireCapability } from '@/lib/adminGuard'
import { supabaseAdminLive as supabaseAdmin, fetchAllRows } from '@/lib/supabase'
import { goodsSales, groupLinesByOrder, isExchangeLine, isExchangeOrder } from '@/lib/sales'
import StatsDashboard from '@/components/admin/StatsDashboard'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export default async function AdminStatsPage() {
  // Revenue figures are sensitive — only tiers with view_stats may open this page.
  await requireCapability('view_stats')

  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()

  // Fetch orders, order items, product variants, products, and site visits in parallel.
  // NOTE: PostgREST caps every response at 1000 rows regardless of `.limit()`, so
  // large datasets (orders, order_items, site_visits) MUST be paginated with
  // fetchAllRows — otherwise the "actual visit count" and sales totals are wrong.
  const [
    orders,
    orderItems,
    variants,
    products,
    visits
  ] = await Promise.all([
    fetchAllRows((from, to) =>
      supabaseAdmin
        .from('orders')
        .select('id, total_syp, total_usd, shipping_fee_syp, shipping_fee_usd, currency_used, status, customer_governorate, created_at')
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to)
    ),
    fetchAllRows((from, to) =>
      supabaseAdmin
        .from('order_items')
        .select('order_id, quantity, product_name, product_id, unit_price_syp, unit_price_usd')
        // order by the unique id — ordering by order_id alone lets pages overlap or skip rows
        .order('id', { ascending: true })
        .range(from, to)
    ),
    // product_variants has more than 1000 rows — unpaginated, the stock total was cut off
    fetchAllRows((from, to) =>
      supabaseAdmin
        .from('product_variants')
        .select('product_id, color, size, quantity')
        .order('id', { ascending: true })
        .range(from, to)
    ),
    fetchAllRows((from, to) =>
      supabaseAdmin
        .from('products')
        .select('id, name, price_syp, price_usd, stock_status')
        .order('id', { ascending: true })
        .range(from, to)
    ),
    fetchAllRows((from, to) =>
      supabaseAdmin
        .from('site_visits')
        .select('session_id, page_path, user_agent, visited_at')
        .gte('visited_at', ninetyDaysAgo)
        .order('visited_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    )
  ])

  // Sales figures show the value of goods sold only: shipping fees and exchange
  // pieces (price 0) are taken out — see lib/sales.ts. Exchange orders stay in the
  // list, flagged, so the status breakdown still covers every order.
  const linesByOrder = groupLinesByOrder(orderItems as any[])
  const ordersNet = orders.map(o => {
    const lines = linesByOrder.get(o.id) ?? []
    const sales = goodsSales(o, lines)
    return { ...o, total_syp: sales.syp, total_usd: sales.usd, is_exchange: isExchangeOrder(lines) }
  })
  const soldItems = orderItems.filter(it => !isExchangeLine(it))

  return (
    <div className="flex flex-col min-h-screen bg-surface w-full max-w-full overflow-x-hidden" dir="rtl">
      <StatsDashboard 
        initialOrders={ordersNet} 
        initialOrderItems={soldItems} 
        initialVariants={variants} 
        initialProducts={products} 
        initialVisits={visits}
      />
    </div>
  )
}
