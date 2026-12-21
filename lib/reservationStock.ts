// ─────────────────────────────────────────────────────────────────────────────
// «الحجز المبدئي» and the stock (supabase/add_reservation_stock.sql).
//
// A reservation made after that file has run takes its pieces the moment it is
// created: a size in stock goes down, a size with nothing left goes below zero
// (the shortage to order from the supplier, listed on the dashboard). Each piece
// remembers it was taken (order_items.stock_taken) and the order is marked
// orders.reservation_stock_taken, so:
//   • «تثبيت الحجز» takes only what was not taken yet (nothing twice);
//   • cancelling, or deleting with «إرجاع الكمية», puts back exactly what was taken;
//   • editing the items puts back the old pieces and takes the new ones;
//   • «الجرد» counts these pieces as still on the shelf until the order is printed.
// Reservations made before the file ran took nothing and keep the old behaviour
// (everything is taken on «تثبيت الحجز»), unless «احجز القطع الآن» is pressed.
// A colour/size that has no stock row at all cannot be taken; it stays untaken
// and is taken on «تثبيت الحجز», once it was added to the stock.
//
// Every function works before the SQL file has run: then nothing is marked and
// takeReservationItems simply takes every piece (the old «تثبيت الحجز»).
// ─────────────────────────────────────────────────────────────────────────────
import { revalidatePath } from 'next/cache'
import { supabaseAdminLive as db } from '@/lib/supabase'
import { syncStockStatus } from '@/lib/stock'

export const RESERVATION_SQL_FILE = 'supabase/add_reservation_stock.sql'

const norm = (s: string | null | undefined) => (s || '').trim()

/** True once supabase/add_reservation_stock.sql has run. */
export async function reservationStockReady(): Promise<boolean> {
  const { error } = await db.from('order_items').select('stock_taken').limit(1)
  return !error
}

/** orders.reservation_stock_taken, read on its own so a missing column never fails the caller. */
export async function reservationTookStock(orderId: string): Promise<boolean> {
  const { data } = await db.from('orders').select('*').eq('id', orderId).maybeSingle()
  return (data as any)?.reservation_stock_taken === true
}

/** Adds `delta` to a variant's quantity with a compare-and-set retry; may go below zero. */
export async function adjustVariantQuantity(variantId: string, delta: number): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: cur } = await db.from('product_variants').select('quantity').eq('id', variantId).single()
    if (!cur) return false
    const current = cur.quantity ?? 0
    const { data: updated } = await db
      .from('product_variants')
      .update({ quantity: current + delta })
      .eq('id', variantId)
      .eq('quantity', current)
      .select('id')
    if (updated && updated.length > 0) return true
  }
  return false
}

type ItemRow = { id: string; product_id: string | null; color: string | null; size: number | null; quantity: number; stock_taken: boolean }

/** The order's items; `marked` is false when the stock_taken column does not exist yet. */
async function loadItems(orderId: string): Promise<{ items: ItemRow[]; marked: boolean }> {
  const withFlag = await db
    .from('order_items')
    .select('id, product_id, color, size, quantity, stock_taken')
    .eq('order_id', orderId)
  if (!withFlag.error) return { items: (withFlag.data ?? []) as ItemRow[], marked: true }
  const plain = await db
    .from('order_items')
    .select('id, product_id, color, size, quantity')
    .eq('order_id', orderId)
  if (plain.error) throw plain.error
  return { items: (plain.data ?? []).map((r: any) => ({ ...r, stock_taken: false })), marked: false }
}

async function variantFor(it: { product_id: string | null; color: string | null; size: number | null }): Promise<string | null> {
  if (!it.product_id) return null
  const { data } = await db.from('product_variants').select('id, color, size').eq('product_id', it.product_id)
  const v = (data ?? []).find((x: any) => norm(x.color) === norm(it.color) && Number(x.size || 0) === Number(it.size || 0))
  return v?.id ?? null
}

/** Sets stock_taken from `from` to `to` on one item; true only if this call changed it. */
async function claim(itemId: string, from: boolean, to: boolean): Promise<boolean> {
  const { data } = await db
    .from('order_items')
    .update({ stock_taken: to })
    .eq('id', itemId)
    .eq('stock_taken', from)
    .select('id')
  return !!data && data.length > 0
}

/** Re-evaluates stock_status and refreshes the pages of the products touched. */
export async function refreshProducts(productIds: Iterable<string>): Promise<void> {
  const ids = Array.from(new Set(Array.from(productIds).filter(Boolean)))
  if (ids.length === 0) return
  await syncStockStatus(ids)
  try {
    const { data } = await db.from('products').select('slug, categories(slug)').in('id', ids)
    for (const p of (data ?? []) as any[]) {
      if (p.slug) revalidatePath(`/product/${p.slug}`)
      const cat = Array.isArray(p.categories) ? p.categories[0]?.slug : p.categories?.slug
      if (cat) revalidatePath(`/category/${cat}`)
    }
    revalidatePath('/')
    revalidatePath('/products')
  } catch (e) {
    console.error('[reservationStock] revalidate soft fail:', e)
  }
}

/**
 * Takes every piece of the order that was not taken yet and has a stock row.
 * Each piece is claimed (stock_taken false → true) before its quantity moves, so
 * two clicks at once never take it twice. All-or-nothing: if one write fails, the
 * pieces taken in this call are put back. Refreshes the products touched.
 */
export async function takeReservationItems(orderId: string): Promise<{ ok: boolean; error?: string }> {
  const { items, marked } = await loadItems(orderId)
  const done: { itemId: string; variantId: string; quantity: number; productId: string }[] = []
  const undo = async () => {
    for (const d of done) {
      await adjustVariantQuantity(d.variantId, d.quantity)
      if (marked) await claim(d.itemId, true, false)
    }
  }
  for (const it of items) {
    if (it.stock_taken || !it.product_id) continue
    const variantId = await variantFor(it)
    if (!variantId) continue // no stock row for this colour/size yet
    if (marked && !(await claim(it.id, false, true))) continue // taken by another click
    if (!(await adjustVariantQuantity(variantId, -it.quantity))) {
      if (marked) await claim(it.id, true, false)
      await undo()
      return { ok: false, error: 'تعذر تحديث المخزون، حاول مجدداً.' }
    }
    done.push({ itemId: it.id, variantId, quantity: it.quantity, productId: it.product_id })
  }
  await refreshProducts(done.map((d) => d.productId))
  return { ok: true }
}

/**
 * Puts back every piece of the order that was taken while it was a reservation.
 * A piece is un-claimed before its quantity goes back, and re-marked if that
 * write fails, so a piece is never returned twice nor lost.
 */
export async function returnReservationItems(orderId: string): Promise<void> {
  const { items, marked } = await loadItems(orderId)
  if (!marked) return
  const products: string[] = []
  for (const it of items) {
    if (!it.stock_taken || !it.product_id) continue
    if (!(await claim(it.id, true, false))) continue // returned by another click
    const variantId = await variantFor(it)
    if (!variantId) continue // the size was removed from the stock since: nothing to put back into
    if (await adjustVariantQuantity(variantId, it.quantity)) products.push(it.product_id)
    else await claim(it.id, false, true)
  }
  await refreshProducts(products)
}
