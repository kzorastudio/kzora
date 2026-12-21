export const dynamic = 'force-dynamic'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { ArrowRight, Package, MapPin, Truck, CreditCard, Clock } from 'lucide-react'
import { supabaseAdmin } from '@/lib/supabase'
import AdminHeader from '@/components/admin/AdminHeader'
import StatusBadge from '@/components/admin/StatusBadge'
import { isPickupOrder } from '@/lib/pickup'
import { formatDate, formatPrice, resolveShippingName, normalizePhone } from '@/lib/utils'
import type { OrderFull } from '@/types'
import OrderStatusUpdater from './OrderStatusUpdater'
import OrderDetailsEditor from './OrderDetailsEditor'
import ShippingFeeEditor from './ShippingFeeEditor'
import OrderItemsEditor from './OrderItemsEditor'
import CopyOrderButton from './CopyOrderButton'
import SendWhatsAppButton from './SendWhatsAppButton'
import RequestReviewButton from './RequestReviewButton'
import ConfirmReservationButton from './ConfirmReservationButton'
import PaymentMethodEditor from './PaymentMethodEditor'
import { requireAdmin } from '@/lib/adminGuard'
import { can, isOwnOrdersOnly, normalizeRole, ROLE_SHORT_LABELS } from '@/lib/permissions'
import { getActiveFlag, FLAG_REASON_LABELS } from '@/lib/customerFlags'
import { RefusedDeliveryButton, RemoveFlagButton } from './RefusedDeliveryButton'
import { mediaUrl } from '@/lib/cloudinaryUrl'

interface OrderDetailPageProps {
  params: { id: string }
}

async function getOrder(id: string): Promise<OrderFull | null> {
  const { data, error } = await supabaseAdmin
    .from('orders')
    .select(
      `
      *,
      items:order_items(*),
      status_history:order_status_history(*),
      creator:created_by_admin_id(id, name, role)
      `
    )
    .eq('id', id)
    .single()

  if (error || !data) return null

  // Sort history ascending
  if (data.status_history) {
    data.status_history.sort(
      (a: { changed_at: string }, b: { changed_at: string }) =>
        new Date(a.changed_at).getTime() - new Date(b.changed_at).getTime()
    )
  }

  return data as OrderFull
}

async function getReviewProducts(order: OrderFull): Promise<{ name: string; slug: string }[]> {
  const ids = Array.from(new Set(order.items.map((i) => i.product_id).filter((id): id is string => !!id)))
  if (ids.length === 0) return []
  const { data } = await supabaseAdmin
    .from('products')
    .select('name, slug')
    .in('id', ids)
    .eq('is_published', true)
  return (data ?? []) as { name: string; slug: string }[]
}

async function getCustomerLoyalty(phone: string) {
  const normalizedPhone = normalizePhone(phone)
  const { data } = await supabaseAdmin
    .from('loyalty_points')
    .select('status, cycle_used')
    .eq('customer_phone', normalizedPhone)
    .eq('cycle_used', false)

  if (!data) return { confirmed_orders_count: 0, pending_orders_count: 0 }

  const confirmed_orders_count = data.filter(d => d.status === 'confirmed').length
  const pending_orders_count = data.filter(d => d.status === 'pending').length

  return { confirmed_orders_count, pending_orders_count }
}

async function getShippingMethodName(slug: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from('shipping_methods')
    .select('name')
    .eq('slug', slug)
    .maybeSingle()
  return resolveShippingName(slug, data?.name ? { [slug]: data.name } : null)
}

export default async function OrderDetailPage({ params }: OrderDetailPageProps) {
  const session = await requireAdmin()

  // Tiers without view_all_orders see only what they created themselves, and the
  // money figures on this page stay hidden from them.
  const ownOrdersOnly = isOwnOrdersOnly(session.role)
  // Back goes to the orders list this role works from, not the dashboard home.
  const backHref = ownOrdersOnly ? '/admin/staff-orders' : '/admin/orders'

  const order = await getOrder(params.id)
  if (!order) notFound()

  // Isolation: defends against reaching another employee's order by typing the URL
  if (ownOrdersOnly && (order as any).created_by_admin_id !== session.id) {
    notFound()
  }

  // Mirrors DELETE /api/orders/[id]: own-orders-only tiers may delete just their
  // own orders, which — given the check above — is exactly what they can see here.
  const canDelete = !ownOrdersOnly || (order as any).created_by_admin_id === session.id

  const deliveryType = (order as any).delivery_type || 'shipping'
  const isPickup = isPickupOrder(order)
  const shippingName = deliveryType === 'delivery' ? 'توصيل عادي (حلب)' : (await getShippingMethodName(order.shipping_company || ''))
  const loyalty = await getCustomerLoyalty(order.customer_phone)

  // «رفض الاستلام» (fails open to null before supabase/add_shipping_batches.sql runs)
  const canFlag = can(session.role, 'flag_customers')
  const flag = canFlag ? await getActiveFlag(order.customer_phone) : null

  // Once the order is on its way, staff can ask the customer for a review of what they bought.
  const canRequestReview = order.status === 'shipped' || order.status === 'delivered'
  const reviewProducts = canRequestReview ? await getReviewProducts(order) : []

  const currency = order.currency_used
  const subtotalRaw = currency === 'USD' ? order.subtotal_usd : order.subtotal_syp
  const discountRaw = currency === 'USD' ? order.discount_amount_usd : order.discount_amount_syp
  const loyaltyDiscountRaw = currency === 'USD' ? order.loyalty_discount_usd : order.loyalty_discount_syp
  const baseDiscountRaw = discountRaw - loyaltyDiscountRaw

  const subtotal = formatPrice(subtotalRaw, currency)
  const baseDiscount = formatPrice(baseDiscountRaw, currency)
  const loyaltyDiscount = formatPrice(loyaltyDiscountRaw, currency)
  const total = formatPrice(currency === 'USD' ? order.total_usd : order.total_syp, currency)
  // What the courier collects on a cash-on-delivery order — same rule as the printed
  // label: Aleppo includes the delivery fee, elsewhere shipping is paid to the company.
  const isAleppoOrder = order.customer_governorate === 'حلب' || deliveryType === 'delivery'
  const shipRaw = currency === 'USD' ? order.shipping_fee_usd : order.shipping_fee_syp
  const dueOnDelivery = formatPrice(
    Math.max(0, subtotalRaw - discountRaw + (isAleppoOrder ? shipRaw || 0 : 0)),
    currency
  )

  return (
    <div className="flex flex-col min-h-screen" dir="rtl">
      <AdminHeader />

      <div className="flex-1 p-6 flex flex-col gap-5">
        {/* Page header — on phones the action buttons drop to their own row */}
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href={backHref}
            className="h-9 w-9 flex items-center justify-center rounded-xl bg-surface-container text-on-surface-variant hover:bg-surface-container-high transition-colors"
            title="رجوع للطلبات"
          >
            <ArrowRight size={18} />
          </Link>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-lg font-arabic font-semibold text-on-surface">
                طلب {order.order_number}
              </h1>
              <StatusBadge status={order.status} />
              {order.is_reservation && (
                <span className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-arabic font-bold bg-violet-100 text-violet-700 border border-violet-200">
                  🔖 طلب وهمي (حجز){(order as any).reservation_stock_taken === true ? ' · القطع محجوزة' : ''}
                </span>
              )}
            </div>
            <p className="text-sm font-arabic text-secondary mt-0.5">
              {formatDate(order.created_at)}
            </p>
            {/* What this reservation does to the stock (lib/reservationStock.ts). Shown
                only once supabase/add_reservation_stock.sql has run (the column exists). */}
            {order.is_reservation && order.status !== 'cancelled' && (order as any).reservation_stock_taken === true && (
              <p className="mt-2 max-w-2xl rounded-xl bg-violet-50 border border-violet-200 px-3 py-2 text-xs font-arabic text-violet-900 leading-relaxed">
                قطع هذا الحجز محجوزة من المخزون، فلا تُباع لزبون آخر. المقاس الناقص يظهر بالسالب: عند وصوله أضفه بزر + في صفحة المنتج، ثم اضغط «تثبيت الحجز». تعديل قطع الحجز يعدّل المخزون معه، وإلغاؤه أو حذفه يُرجع قطعه.
              </p>
            )}
            {order.is_reservation && order.status !== 'cancelled' && (order as any).reservation_stock_taken === false && !order.printed && (
              <p className="mt-2 max-w-2xl rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-arabic text-amber-900 leading-relaxed">
                حجز قديم: قطعه غير محجوزة بعد، فقد تُباع لزبون آخر. اضغط «احجز القطع الآن» مرة واحدة لتُسحب من المخزون.
              </p>
            )}
          </div>
          <div className="w-full sm:w-auto sm:shrink-0 flex flex-wrap items-center gap-2">
            {order.is_reservation && order.status !== 'cancelled' && (
              <ConfirmReservationButton
                orderId={order.id}
                tookStock={(order as any).reservation_stock_taken === true}
                canTakeNow={
                  // only once supabase/add_reservation_stock.sql has run (the column exists)
                  (order as any).reservation_stock_taken === false &&
                  !order.printed
                }
              />
            )}
            <SendWhatsAppButton order={order} />
            {reviewProducts.length > 0 && (
              <RequestReviewButton
                customerName={order.customer_full_name}
                customerPhone={order.customer_phone}
                products={reviewProducts}
              />
            )}
            <CopyOrderButton order={order} />
            {canFlag && !flag && <RefusedDeliveryButton orderId={order.id} alreadyCancelled={order.status === 'cancelled'} />}
          </div>
        </div>

        {flag && (
          <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-red-50 border border-red-200 text-sm font-arabic text-red-800">
            <span className="flex-1 min-w-[200px] leading-relaxed">
              🚫 هذا الزبون {FLAG_REASON_LABELS[flag.reason] ?? FLAG_REASON_LABELS.refused_delivery}
              {flag.order_number && <> (<span dir="ltr">{flag.order_number}</span>)</>}
              . طلبه من الموقع يجب أن يكون بالدفع المسبق عبر شام كاش.
            </span>
            {can(session.role, 'unflag_customers') && <RemoveFlagButton phone={flag.phone} />}
          </div>
        )}

        {/* Main layout: two columns */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
          {/* LEFT: Order items */}
          <div className="xl:col-span-2 flex flex-col gap-5">
            {/* Items card */}
            <div className="bg-surface-container-lowest rounded-2xl shadow-ambient overflow-hidden">
              <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-outline-variant/40">
                <div className="flex items-center gap-2">
                  <Package size={18} className="text-secondary" />
                  <h2 className="text-sm font-arabic font-semibold text-on-surface">
                    المنتجات ({order.items.length})
                  </h2>
                </div>
                {/* Item editing with inventory reconciliation — all orders.
                    Store orders keep their stored discount amount on recompute. */}
                <OrderItemsEditor order={order} />
              </div>
              <div className="divide-y divide-outline-variant/20">
                {order.items.map((item) => (
                  <div key={item.id} className="flex items-start gap-4 px-5 py-4">
                    {/* Image */}
                    <div className="h-16 w-16 rounded-xl overflow-hidden bg-surface-container shrink-0">
                      {item.product_image ? (
                        <Image
                          src={mediaUrl(item.product_image)}
                          alt={item.product_name}
                          width={64}
                          height={64}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="h-full w-full flex items-center justify-center text-secondary/40 text-xs font-arabic">
                          لا صورة
                        </div>
                      )}
                    </div>

                    {/* Info */}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-arabic font-medium text-on-surface leading-tight">
                        {item.product_name}
                      </p>
                      <div className="flex flex-wrap items-center gap-3 mt-1 text-xs font-arabic text-secondary">
                        {item.color && <span>اللون: {item.color}</span>}
                        {item.size  && <span>المقاس: {item.size}</span>}
                        <span>الكمية: {item.quantity}</span>
                      </div>
                    </div>

                    {/* Price */}
                    <div className="text-right shrink-0" dir="rtl">
                      {!ownOrdersOnly && (
                        <p className="text-sm font-label font-semibold text-on-surface">
                          {order.currency_used === 'USD'
                            ? formatPrice(item.unit_price_usd * item.quantity, 'USD')
                            : formatPrice(item.unit_price_syp * item.quantity, 'SYP')}
                        </p>
                      )}
                      <p className="text-xs font-label text-secondary mt-0.5">
                        {item.quantity} قطعة
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Status history timeline */}
            {order.status_history.length > 0 && (
              <div className="bg-surface-container-lowest rounded-2xl shadow-ambient p-5">
                <div className="flex items-center gap-2 mb-4">
                  <Clock size={18} className="text-secondary" />
                  <h2 className="text-sm font-arabic font-semibold text-on-surface">سجل الحالات</h2>
                </div>
                <div className="flex flex-col gap-3">
                  {order.status_history.map((entry, idx) => (
                    <div key={entry.id} className="flex items-start gap-3">
                      {/* Timeline dot */}
                      <div className="flex flex-col items-center shrink-0 mt-1">
                        <div
                          className={`h-3 w-3 rounded-full border-2 ${
                            idx === order.status_history.length - 1
                              ? 'bg-primary border-primary'
                              : 'bg-surface-container-high border-outline-variant'
                          }`}
                        />
                        {idx < order.status_history.length - 1 && (
                          <div className="w-px flex-1 min-h-[20px] bg-outline-variant/40 mt-1" />
                        )}
                      </div>
                      {/* Content */}
                      <div className="flex-1 pb-1">
                        <StatusBadge status={entry.status} />
                        <p className="text-xs font-arabic text-secondary mt-1">
                          {new Date(entry.changed_at).toLocaleString('ar-SY', {
                            timeZone: 'Asia/Damascus',
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT: Sidebar cards */}
          <div className="flex flex-col gap-4">
            {/* Customer info */}
            <div className="bg-surface-container-lowest rounded-2xl shadow-ambient p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapPin size={16} className="text-secondary" />
                  <h3 className="text-sm font-arabic font-semibold text-on-surface">معلومات العميل</h3>
                </div>
                {/* Editor component (Client) */}
                <OrderDetailsEditor order={order} />
              </div>
              <div className="flex flex-col gap-2 text-sm font-arabic">
                <div className="flex justify-between">
                  <span className="text-secondary">الاسم</span>
                  <span className="text-on-surface font-medium">{order.customer_full_name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-secondary">الهاتف</span>
                  <span className="text-on-surface font-label" dir="ltr">{order.customer_phone}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-secondary">المحافظة</span>
                  <span className="text-on-surface font-medium">{order.customer_governorate}</span>
                </div>
                {(order as any).center_name && (
                  <div className="flex justify-between">
                    <span className="text-secondary">المركز / الفرع</span>
                    <span className="text-on-surface font-medium">{(order as any).center_name}</span>
                  </div>
                )}
                {(order.customer_governorate === 'حلب' || (order as any).delivery_type === 'delivery') && order.customer_address && (
                  <div className="flex flex-col gap-1">
                    <span className="text-secondary">العنوان التفصيلي</span>
                    <span className="text-on-surface text-xs leading-relaxed bg-surface-container rounded-lg px-3 py-2">
                      {order.customer_address}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Loyalty info (hide for employees) */}
            {!ownOrdersOnly && (
              <div className="bg-surface-container-lowest rounded-2xl shadow-ambient p-5 flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <Clock size={16} className="text-secondary" />
                  <h3 className="text-sm font-arabic font-semibold text-on-surface">نقاط الولاء للعميل</h3>
                </div>
                <div className="flex flex-col gap-2 text-sm font-arabic text-on-surface">
                  <div className="flex justify-between items-center">
                    <span className="text-secondary">الطلبات المؤكدة</span>
                    <span className="text-[#006E1C] font-bold">{loyalty?.confirmed_orders_count || 0}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-secondary">الطلبات القيد الانتظار</span>
                    <span className="text-amber-700 font-bold">{loyalty?.pending_orders_count || 0}</span>
                  </div>
                  <div className="mt-2 p-3 bg-blue-50 text-blue-800 text-[11px] rounded-xl border border-blue-100 flex items-start gap-1.5 leading-relaxed">
                    <span className="text-lg">💡</span>
                    <span className="flex-1 font-arabic">
                      تزداد النقاط المؤكدة للعميل بشكل فعلي فقط عند تغيير حالة هذا الطلب إلى "تم التوصيل". 
                      هذا يحمي من كسب النقاط لطلبات غير مستلمة.
                      عند وصول العدد لـ 3، يحصل العميل على خصم بقيمة 1000 ل.س في طلبه القادم.
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Shipping info */}
            <div className="bg-surface-container-lowest rounded-2xl shadow-ambient p-5 flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <Truck size={16} className="text-secondary" />
                <h3 className="text-sm font-arabic font-semibold text-on-surface">معلومات الشحن</h3>
              </div>
              <div className="text-sm font-arabic">
                <span className="text-secondary">{deliveryType === 'delivery' ? 'نوع التوصيل: ' : 'شركة الشحن: '} </span>
                <span className="text-on-surface font-medium">
                  {isPickup ? '📍 استلام من المكتب (حلب)' : deliveryType === 'delivery' ? '🚀 توصيل عادي (مندوب داخلي)' : shippingName}
                </span>
              </div>
              {(order as any).payment_transaction_id && (
                <div className="flex justify-between items-center bg-[#FFF3E0] px-3 py-2 rounded-xl border border-[#FFB74D]/30">
                  <span className="text-xs font-arabic text-[#5D4037]">رمز عملية التحويل</span>
                  <span className="text-xs font-label font-bold text-[#E65100]" dir="ltr">
                    {(order as any).payment_transaction_id}
                  </span>
                </div>
              )}
              {order.consent_accepted_at && (
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-arabic text-secondary">
                    وافق الزبون قبل الطلب ✓
                    <span className="text-[11px] text-secondary/70 mr-1" dir="ltr">
                      {new Date(order.consent_accepted_at).toLocaleString('en-GB', { timeZone: 'Asia/Damascus', dateStyle: 'short', timeStyle: 'short' })}
                    </span>
                  </span>
                  <p className="text-xs font-arabic text-on-surface bg-surface-container rounded-lg px-3 py-2 leading-relaxed">
                    {order.consent_text}
                  </p>
                </div>
              )}
              {order.notes && (
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-arabic text-secondary">ملاحظات</span>
                  <p className="text-xs font-arabic text-on-surface bg-surface-container rounded-lg px-3 py-2 leading-relaxed">
                    {order.notes}
                  </p>
                </div>
              )}
            </div>

            {/* Order totals (hide for employees) */}
            {!ownOrdersOnly && (
              <div className="bg-surface-container-lowest rounded-2xl shadow-ambient p-5 flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <CreditCard size={16} className="text-secondary" />
                  <h3 className="text-sm font-arabic font-semibold text-on-surface">ملخص الطلب</h3>
                </div>
                <div className="flex flex-col gap-2 text-sm font-arabic">
                  <div className="flex justify-between">
                    <span className="text-secondary">المجموع الفرعي</span>
                    <span className="text-on-surface">{subtotal}</span>
                  </div>
                  {baseDiscountRaw > 0 && (
                    <div className="flex justify-between">
                      <span className="text-secondary">
                        {order.coupon_code ? `خصم الكوبون (${order.coupon_code})` : 'حسم تعدد القطع'}
                      </span>
                      <span className="text-tertiary font-medium" dir="rtl">
                        {baseDiscount}
                      </span>
                    </div>
                  )}
                  {loyaltyDiscountRaw > 0 && (
                    <div className="flex justify-between">
                      <span className="text-secondary">خصم الولاء 🎁</span>
                      <span className="text-[#BA1A1A] font-medium" dir="rtl">
                        {loyaltyDiscount}
                      </span>
                    </div>
                  )}
                  <ShippingFeeEditor
                    orderId={order.id}
                    updatedAt={order.updated_at}
                    currency={order.currency_used === 'USD' ? 'USD' : 'SYP'}
                    feeSyp={order.shipping_fee_syp || 0}
                    feeUsd={order.shipping_fee_usd || 0}
                    determinedLater={!!order.shipping_fee_determined}
                  />
                  <div className="flex justify-between pt-2 border-t border-outline-variant/40">
                    <span className="text-on-surface font-semibold">الإجمالي</span>
                    <span className="text-on-surface font-bold text-base">{total}</span>
                  </div>
                  <PaymentMethodEditor
                    orderId={order.id}
                    paymentMethod={order.payment_method}
                    dueOnDelivery={dueOnDelivery}
                  />
                  <div className="flex justify-between items-center bg-surface-container/50 px-3 py-2 rounded-xl border border-outline-variant/30 mt-1">
                    <span className="text-secondary text-xs">مصدر الطلب</span>
                    <span className="text-[11px] font-arabic font-bold text-on-surface">
                      {!(order as any).creator
                        ? '🌐 المتجر'
                        : (order as any).creator.role === 'super_admin'
                          ? `👑 الأدمن (${(order as any).creator.name})`
                          : `👤 ${ROLE_SHORT_LABELS[normalizeRole((order as any).creator.role) ?? 'order_staff']} (${(order as any).creator.name})`}
                    </span>
                  </div>
                  <div className="text-xs text-secondary text-center mt-1">
                    العملة المستخدمة: {order.currency_used}
                  </div>
                </div>
              </div>
            )}

            {/* Status update (client component) */}
            <OrderStatusUpdater
              orderId={order.id}
              currentStatus={order.status}
              canDelete={canDelete}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
