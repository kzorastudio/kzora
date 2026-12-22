import { isExchangeOrder } from '@/lib/sales'
import { NextRequest, NextResponse } from 'next/server'
import { reservationTookStock, returnReservationItems, takeReservationItems } from '@/lib/reservationStock'
import { authorizeAnyAdmin } from '@/lib/adminGuard'
import { isOwnOrdersOnly } from '@/lib/permissions'
import { syncStockStatus } from '@/lib/stock'
import { supabaseAdminLive as supabaseAdmin } from '@/lib/supabase'
import type { OrderStatus } from '@/types'
import { normalizePhone } from '@/lib/utils'
import { sendPurchaseEvent } from '@/lib/metaCapi'
import { flagCancelledOrder, unflagCancelledOrder } from '@/lib/customerFlags'

// ─── GET /api/orders/[id] ─────────────────────────────────────────────────────
// Admin only. Returns full order with items and status history.
export async function GET(
  _request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const auth = await authorizeAnyAdmin(_request)
    if ('response' in auth) return auth.response
    const { session } = auth

    const { id } = params

    const { data: order, error } = await supabaseAdmin
      .from('orders')
      .select(
        `
        *,
        items:order_items(*),
        status_history:order_status_history(*)
        `
      )
      .eq('id', id)
      .single()

    if (error || !order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }

    // Ownership isolation: own-orders-only tiers may view only what they created.
    if (isOwnOrdersOnly(session.role) && order.created_by_admin_id !== session.id) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }

    // Sort status history by changed_at ascending
    if (order.status_history) {
      order.status_history.sort(
        (a: { changed_at: string }, b: { changed_at: string }) =>
          new Date(a.changed_at).getTime() - new Date(b.changed_at).getTime()
      )
    }

    return NextResponse.json({ order })
  } catch (err) {
    console.error('Order GET [id] unexpected error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ─── PUT /api/orders/[id] ─────────────────────────────────────────────────────
// Admin only. Updates order status and appends to status history.
export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const auth = await authorizeAnyAdmin(request)
    if ('response' in auth) return auth.response
    const { session } = auth

    const body = await request.json()
    const { id } = params
    const { 
      status, 
      notes, 
      customer_full_name, 
      customer_phone, 
      customer_governorate, 
      customer_address, 
      center_name,
      shipping_company,
      delivery_type,
      payment_method
    } = body

    // ─── Fetch current order to check status change ───────────────────────
    const { data: currentOrder, error: fetchErr } = await supabaseAdmin
      .from('orders')
      .select('status, loyalty_discount_syp, customer_phone, created_by_admin_id, is_reservation, updated_at, customer_full_name, customer_governorate, customer_address, center_name, shipping_company, delivery_type, notes')
      .eq('id', id)
      .single()

    if (fetchErr || !currentOrder) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }

    // ─── Ownership isolation: own-orders-only tiers may modify only their own ───
    if (isOwnOrdersOnly(session.role) && currentOrder.created_by_admin_id !== session.id) {
      return NextResponse.json({ error: 'غير مصرح لك بتعديل هذا الطلب' }, { status: 403 })
    }

    // ─── Conflict check (field level) ─────────────────────────────────────
    // The details form sends the values it loaded (client_original). We refuse
    // only when one of THOSE fields was changed by someone else meanwhile.
    // The old check compared updated_at, which a DB trigger bumps on every
    // update (status, printing, payment, the user's own previous save), so it
    // kept locking the order for five minutes for no real reason.
    // Old open tabs still send client_updated_at — it is deliberately ignored.
    const original = body.client_original
    if (original && typeof original === 'object') {
      const CHECKED = ['customer_full_name', 'customer_phone', 'customer_governorate', 'customer_address',
        'center_name', 'shipping_company', 'delivery_type', 'notes'] as const
      const norm = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())
      const changedElsewhere = CHECKED.filter((k) =>
        k in original && norm((original as any)[k]) !== norm((currentOrder as any)[k]) &&
        // Same value as what this save writes anyway → no real conflict.
        norm(body[k]) !== norm((currentOrder as any)[k])
      )
      if (changedElsewhere.length > 0) {
        return NextResponse.json(
          { error: 'بيانات هذا الطلب تعدّلت من جهاز آخر. حمّلنا آخر نسخة — راجعها وعدّل من جديد.', code: 'details_changed' },
          { status: 409 }
        )
      }
    }

    // ─── Build update fields ──────────────────────────────────────────────
    const updateFields: Record<string, any> = {
      updated_at: new Date().toISOString(),
    }

    if (status) {
      const validStatuses: OrderStatus[] = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled']
      if (!validStatuses.includes(status)) {
        return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
      }
      updateFields.status = status
    }

    if (notes !== undefined) updateFields.notes = notes
    if (customer_full_name !== undefined) updateFields.customer_full_name = customer_full_name
    if (customer_phone !== undefined) updateFields.customer_phone = normalizePhone(customer_phone)
    if (customer_governorate !== undefined) updateFields.customer_governorate = customer_governorate
    if (customer_address !== undefined) updateFields.customer_address = customer_address
    if (center_name !== undefined) updateFields.center_name = center_name
    if (shipping_company !== undefined) updateFields.shipping_company = shipping_company
    if (delivery_type !== undefined) updateFields.delivery_type = delivery_type
    if (payment_method !== undefined) {
      if (payment_method !== 'cod' && payment_method !== 'sham_cash') {
        return NextResponse.json({ error: 'طريقة دفع غير صالحة' }, { status: 400 })
      }
      updateFields.payment_method = payment_method
    }

    // ─── Delivery fee for this order (money is hidden from own-orders-only tiers) ───
    // The total moves by exactly the change in fee, so discounts already applied stay intact.
    const feeSyp = body.shipping_fee_syp
    const feeUsd = body.shipping_fee_usd
    if (feeSyp !== undefined || feeUsd !== undefined) {
      if (isOwnOrdersOnly(session.role)) {
        return NextResponse.json({ error: 'غير مصرح لك بتعديل أجرة التوصيل' }, { status: 403 })
      }
      const nextSyp = Number(feeSyp)
      const nextUsd = Number(feeUsd)
      if (!Number.isFinite(nextSyp) || !Number.isFinite(nextUsd) || nextSyp < 0 || nextUsd < 0) {
        return NextResponse.json({ error: 'قيمة الأجرة غير صحيحة' }, { status: 400 })
      }
      const { data: money } = await supabaseAdmin
        .from('orders')
        .select('shipping_fee_syp, shipping_fee_usd, total_syp, total_usd')
        .eq('id', id)
        .single()
      if (!money) return NextResponse.json({ error: 'Order not found' }, { status: 404 })

      updateFields.shipping_fee_syp = Math.round(nextSyp)
      updateFields.shipping_fee_usd = parseFloat(nextUsd.toFixed(2))
      updateFields.total_syp = Math.max(0, (money.total_syp || 0) - (money.shipping_fee_syp || 0) + updateFields.shipping_fee_syp)
      updateFields.total_usd = Math.max(0, parseFloat(((money.total_usd || 0) - (money.shipping_fee_usd || 0) + updateFields.shipping_fee_usd).toFixed(2)))
      // A fee typed in by staff is settled — no longer "to be agreed with the seller"
      updateFields.shipping_fee_determined = false
    }

    // ─── 1. PRIMARY UPDATE: Change the Order Status (Atomic) ─────────────
    const { data: updatedOrder, error: updateError } = await supabaseAdmin
      .from('orders')
      .update(updateFields)
      .eq('id', id)
      .select()
      .single()

    if (updateError || !updatedOrder) {
      console.error('[ORDER_UPDATE_API] Primary update failed:', updateError)
      return NextResponse.json({ 
        error: 'Update failed', 
        message: updateError?.message,
        code: updateError?.code
      }, { status: 500 })
    }

    // ─── 2. SECONDARY UPDATES: (Run in background or safely) ─────────────
    // These won't block the successful response if they fail
    
    // Status History
    if (status && status !== currentOrder.status) {
      try {
        await supabaseAdmin
          .from('order_status_history')
          .insert({
            order_id: id,
            status,
            changed_at: new Date().toISOString(),
          })
      } catch (e) {
        console.error('[ORDER_UPDATE_API] History insertion soft fail:', e)
      }

      // Automatic stock restore / deduction on status transitions (ملغي مرتجع)
      if (!currentOrder.is_reservation) {
        try {
          if (status === 'cancelled' && currentOrder.status !== 'cancelled') {
            // Restore inventory to stock
            const { data: items } = await supabaseAdmin
              .from('order_items')
              .select('product_id, color, size, quantity')
              .eq('order_id', id)

            const productIdsToCheck = new Set<string>()
            for (const item of items ?? []) {
              if (!item.product_id) continue
              const { data: variant } = await supabaseAdmin
                .from('product_variants')
                .select('id, quantity')
                .eq('product_id', item.product_id)
                .eq('color', item.color ?? '')
                .eq('size', item.size ?? 0)
                .single()

              if (variant) {
                await supabaseAdmin
                  .from('product_variants')
                  .update({ quantity: variant.quantity + item.quantity })
                  .eq('id', variant.id)
                productIdsToCheck.add(item.product_id)
              }
            }
            await syncStockStatus(productIdsToCheck)
          } else if (currentOrder.status === 'cancelled' && status !== 'cancelled') {
            // Re-deduct inventory if un-cancelled
            const { data: items } = await supabaseAdmin
              .from('order_items')
              .select('product_id, color, size, quantity')
              .eq('order_id', id)

            const productIdsToCheck = new Set<string>()
            for (const item of items ?? []) {
              if (!item.product_id) continue
              const { data: variant } = await supabaseAdmin
                .from('product_variants')
                .select('id, quantity')
                .eq('product_id', item.product_id)
                .eq('color', item.color ?? '')
                .eq('size', item.size ?? 0)
                .single()

              if (variant) {
                await supabaseAdmin
                  .from('product_variants')
                  .update({ quantity: Math.max(0, variant.quantity - item.quantity) })
                  .eq('id', variant.id)
                productIdsToCheck.add(item.product_id)
              }
            }
            await syncStockStatus(productIdsToCheck)
          }
        } catch (stockErr) {
          console.error('[ORDER_UPDATE_API] Stock transition soft fail:', stockErr)
        }
      } else {
        // A reservation puts back only the pieces it took (supabase/add_reservation_stock.sql);
        // an older one took nothing, so nothing moves. Un-cancelling takes them again.
        try {
          if (status === 'cancelled' && currentOrder.status !== 'cancelled') {
            await returnReservationItems(id)
          } else if (currentOrder.status === 'cancelled' && status !== 'cancelled' && (await reservationTookStock(id))) {
            await takeReservationItems(id)
          }
        } catch (stockErr) {
          console.error('[ORDER_UPDATE_API] Reservation stock soft fail:', stockErr)
        }
      }

      // «ملغي مرتجع» → the customer's next website order must be prepaid (Sham Cash).
      // Un-cancelling drops the automatic flag again. Both soft-fail.
      if (status === 'cancelled' && currentOrder.status !== 'cancelled') {
        await flagCancelledOrder(updatedOrder as any, session)
      } else if (currentOrder.status === 'cancelled' && status !== 'cancelled') {
        await unflagCancelledOrder(updatedOrder as any, session)
      }

      // Loyalty Points Logic
      try {
        let pointStatus = 'pending'
        if (status === 'delivered') pointStatus = 'confirmed'
        else if (status === 'cancelled') pointStatus = 'cancelled'
        
        // Update order point
        await supabaseAdmin
          .from('loyalty_points')
          .update({ status: pointStatus })
          .eq('order_id', id)

        // Revert points if cancelled and discount was used
        if (status === 'cancelled' && currentOrder.loyalty_discount_syp > 0) {
          const { data: pointsToRevert } = await supabaseAdmin
            .from('loyalty_points')
            .select('id')
            .eq('customer_phone', normalizePhone(currentOrder.customer_phone))
            .eq('cycle_used', true)
            .order('created_at', { ascending: false })
            .limit(3)
          
          if (pointsToRevert && pointsToRevert.length > 0) {
            await supabaseAdmin
              .from('loyalty_points')
              .update({ cycle_used: false })
              .in('id', pointsToRevert.map(p => p.id))
          }
        }
      } catch (e) {
        console.error('[ORDER_UPDATE_API] Loyalty logic soft fail:', e)
      }

      // ─── Meta Conversions API — Purchase عند تأكيد الطلب ──────────────────
      // نرسل الحدث مرّة واحدة فقط عندما يصبح الطلب مؤكّداً (أو مشحوناً/مُسلّماً)،
      // مستخدمين بيانات المتصفّح المخزّنة وقت الإنشاء. fb_purchase_sent يمنع
      // الإرسال المكرّر. Soft-fail: لا يؤثّر على تحديث الطلب إطلاقاً.
      const confirmedStatuses = ['confirmed', 'shipped', 'delivered']
      if (confirmedStatuses.includes(status) && !(updatedOrder as any).fb_purchase_sent) {
        try {
          const { data: fbItems } = await supabaseAdmin
            .from('order_items')
            .select('product_id, quantity, unit_price_syp, unit_price_usd')
            .eq('order_id', id)

          // An exchange is not a purchase: nothing to report to Meta.
          const isExchange = isExchangeOrder(fbItems ?? [])
          const useUsd = ((updatedOrder as any).total_usd ?? 0) > 0
          if (!isExchange) await sendPurchaseEvent({
            orderId: id,
            value: useUsd ? (updatedOrder as any).total_usd : (updatedOrder as any).total_syp,
            currency: useUsd ? 'USD' : 'SYP',
            customer: {
              phone: (updatedOrder as any).customer_phone,
              fullName: (updatedOrder as any).customer_full_name,
              city: (updatedOrder as any).customer_governorate,
            },
            contents: (fbItems ?? []).map((i: any) => ({
              id: i.product_id,
              quantity: i.quantity,
              item_price: useUsd ? i.unit_price_usd : i.unit_price_syp,
            })),
            clientUserAgent: (updatedOrder as any).fb_client_ua,
            clientIpAddress: (updatedOrder as any).fb_client_ip,
            fbp: (updatedOrder as any).fb_fbp,
            fbc: (updatedOrder as any).fb_fbc,
            eventSourceUrl: (updatedOrder as any).fb_event_source_url,
          })

          // علّم الطلب أنّ الحدث أُرسل حتى لا يتكرّر
          if (!isExchange) await supabaseAdmin
            .from('orders')
            .update({ fb_purchase_sent: true })
            .eq('id', id)
        } catch (e) {
          console.error('[ORDER_UPDATE_API] Meta CAPI Purchase soft fail:', e)
        }
      }
    }

    return NextResponse.json({ order: updatedOrder })
  } catch (err) {
    console.error('Order PUT [id] unexpected error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ─── DELETE /api/orders/[id] ──────────────────────────────────────────────────
// Admin only. Deletes order.
// Query param: ?restore_stock=true  → restores product_variants quantities before deleting
export async function DELETE(
  _request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const auth = await authorizeAnyAdmin(_request)
    if ('response' in auth) return auth.response
    const { session } = auth

    const { id } = params

    // Ownership isolation: own-orders-only tiers may delete only the orders they
    // created themselves. Tiers with view_all_orders may delete any order.
    if (isOwnOrdersOnly(session.role)) {
      const { data: owner, error: ownerErr } = await supabaseAdmin
        .from('orders')
        .select('created_by_admin_id')
        .eq('id', id)
        .single()

      if (ownerErr || !owner) {
        return NextResponse.json({ error: 'الطلب غير موجود' }, { status: 404 })
      }
      if (owner.created_by_admin_id !== session.id) {
        return NextResponse.json({ error: 'غير مصرح لك بحذف هذا الطلب' }, { status: 403 })
      }
    }

    const url = new URL(_request.url)
    const restoreStock = url.searchParams.get('restore_stock') === 'true'

    // A reservation restores only the pieces it took (never the generic restore below).
    const { data: delMeta } = await supabaseAdmin.from('orders').select('is_reservation').eq('id', id).maybeSingle()
    if (restoreStock && delMeta?.is_reservation === true) {
      await returnReservationItems(id)
    }

    // ─── Restore stock if requested ───────────────────────────────────────
    if (restoreStock && delMeta?.is_reservation !== true) {
      // 1. Fetch all order items (product_id, color, size, quantity)
      const { data: items, error: itemsErr } = await supabaseAdmin
        .from('order_items')
        .select('product_id, color, size, quantity')
        .eq('order_id', id)

      if (itemsErr) {
        console.error('[DELETE] Failed to fetch order items:', itemsErr)
        return NextResponse.json({ error: 'فشل جلب عناصر الطلب' }, { status: 500 })
      }

      // 2. For each item, find matching variant and restore quantity
      const productIdsToCheck = new Set<string>()
      for (const item of items ?? []) {
        if (!item.product_id) continue

        // Find variant by product_id + color + size
        const { data: variant } = await supabaseAdmin
          .from('product_variants')
          .select('id, quantity')
          .eq('product_id', item.product_id)
          .eq('color', item.color ?? '')
          .eq('size', item.size ?? 0)
          .single()

        if (variant) {
          await supabaseAdmin
            .from('product_variants')
            .update({ quantity: variant.quantity + item.quantity })
            .eq('id', variant.id)

          productIdsToCheck.add(item.product_id)
        }
      }

      // 3. Re-evaluate stock_status now that the pieces are back in inventory
      await syncStockStatus(productIdsToCheck)

      // 4. Revert loyalty points cycle_used if this order used a loyalty discount
      const { data: orderMeta } = await supabaseAdmin
        .from('orders')
        .select('loyalty_discount_syp, customer_phone')
        .eq('id', id)
        .single()

      if (orderMeta && orderMeta.loyalty_discount_syp > 0) {
        // Cancel this order's loyalty point
        await supabaseAdmin
          .from('loyalty_points')
          .update({ status: 'cancelled' })
          .eq('order_id', id)

        // Revert the 3 points that were marked cycle_used when the discount was applied
        const { data: pointsToRevert } = await supabaseAdmin
          .from('loyalty_points')
          .select('id')
          .eq('customer_phone', normalizePhone(orderMeta.customer_phone))
          .eq('cycle_used', true)
          .order('created_at', { ascending: false })
          .limit(3)

        if (pointsToRevert && pointsToRevert.length > 0) {
          await supabaseAdmin
            .from('loyalty_points')
            .update({ cycle_used: false })
            .in('id', pointsToRevert.map((p: { id: string }) => p.id))
        }
      }
    }

    // ─── Delete order (cascades to order_items, status_history, loyalty_points) ─
    const { error } = await supabaseAdmin
      .from('orders')
      .delete()
      .eq('id', id)

    if (error) {
      console.error('Supabase delete error:', error)
      return NextResponse.json({ error: 'فشل حذف الطلب' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('Order DELETE [id] unexpected error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
