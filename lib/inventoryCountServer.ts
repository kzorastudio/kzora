// Server-only reads for «الجرد». Nothing in this file writes.
import { supabaseAdminLive as db, fetchAllRows } from './supabase'
import {
  PENDING_STATUSES,
  expectedOnShelf,
  isMissingTable,
  variantKey,
  type CountProduct,
  type CountSheet,
} from './inventoryCount'

const CHUNK = 200

function chunks<T>(list: T[], size = CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** True once supabase/add_inventory_counts.sql has run. */
export async function inventoryTablesReady(): Promise<boolean> {
  const { error } = await db.from('inventory_counts').select('id').limit(1)
  return !isMissingTable(error)
}

export interface PendingPiece {
  key: string
  product_id: string
  color: string
  size: number
  quantity: number
  order_number: string
}

/**
 * Every piece still on the shelf because its order is not printed yet:
 * printed = false, status pending/confirmed, not a reservation (a reservation
 * counts only the pieces it took, see lib/reservationStock.ts).
 * Optionally limited to some products.
 */
export async function loadPendingPieces(productIds?: string[]): Promise<PendingPiece[]> {
  type OpenOrder = { id: string; order_number: string; is_reservation: boolean | null; reservation_stock_taken?: boolean | null }
  const listOrders = (cols: string) => fetchAllRows<OpenOrder>(
    (from, to) => db
      .from('orders')
      .select(cols)
      .eq('printed', false)
      .in('status', PENDING_STATUSES as unknown as string[])
      .order('id')
      .range(from, to) as any
  )
  // reservation_stock_taken exists once supabase/add_reservation_stock.sql has run.
  let marked = true
  let orders: OpenOrder[]
  try {
    orders = await listOrders('id, order_number, is_reservation, reservation_stock_taken')
  } catch {
    marked = false
    orders = await listOrders('id, order_number, is_reservation')
  }
  // is_reservation may be null on old rows: only an explicit true is a reservation.
  // A reservation counts only if it took its pieces, and then only those pieces.
  const open = orders.filter((o) => o.is_reservation !== true || (marked && o.reservation_stock_taken === true))
  if (open.length === 0) return []
  const numberOf = new Map(open.map((o) => [o.id, o.order_number]))
  const reservation = new Set(open.filter((o) => o.is_reservation === true).map((o) => o.id))
  const wanted = productIds ? new Set(productIds) : null

  const pieces: PendingPiece[] = []
  for (const ids of chunks(open.map((o) => o.id))) {
    const items = await fetchAllRows<{ id: string; order_id: string; product_id: string | null; color: string | null; size: number | null; quantity: number; stock_taken?: boolean }>(
      (from, to) => db
        .from('order_items')
        .select(marked ? 'id, order_id, product_id, color, size, quantity, stock_taken' : 'id, order_id, product_id, color, size, quantity')
        .in('order_id', ids)
        .order('id')
        .range(from, to) as any
    )
    for (const it of items) {
      if (reservation.has(it.order_id) && it.stock_taken !== true) continue
      if (!it.product_id) continue
      if (wanted && !wanted.has(it.product_id)) continue
      pieces.push({
        key: variantKey(it.product_id, it.color, it.size),
        product_id: it.product_id,
        color: (it.color || '').trim(),
        size: Number(it.size || 0),
        quantity: Number(it.quantity || 0),
        order_number: numberOf.get(it.order_id) || '',
      })
    }
  }
  return pieces
}

export interface VariantRow {
  id: string
  product_id: string
  color: string | null
  size: number | string | null
  quantity: number | null
}

export async function loadVariants(productIds: string[]): Promise<VariantRow[]> {
  const out: VariantRow[] = []
  for (const ids of chunks(productIds)) {
    const rows = await fetchAllRows<VariantRow>(
      (from, to) => db
        .from('product_variants')
        .select('id, product_id, color, size, quantity')
        .in('product_id', ids)
        .order('id')
        .range(from, to)
    )
    out.push(...rows)
  }
  return out
}

export async function loadVariantsById(variantIds: string[]): Promise<VariantRow[]> {
  const out: VariantRow[] = []
  for (const ids of chunks(variantIds)) {
    const { data, error } = await db
      .from('product_variants')
      .select('id, product_id, color, size, quantity')
      .in('id', ids)
    if (error) throw error
    out.push(...((data ?? []) as VariantRow[]))
  }
  return out
}

/**
 * The main photo of each product (else its first one). Only a visual aid: if it
 * cannot be read the count must still work, so an error gives no photos.
 */
export async function loadMainImages(productIds: string[]): Promise<Map<string, string>> {
  type ImageRow = { product_id: string; url: string; is_main: boolean | null; display_order: number | null }
  const best = new Map<string, ImageRow>()
  const rank = (r: ImageRow) => (r.is_main ? -1 : r.display_order ?? 0)
  try {
    for (const ids of chunks(productIds)) {
      const rows = await fetchAllRows<ImageRow>(
        (from, to) => db
          .from('product_images')
          .select('product_id, url, is_main, display_order')
          .in('product_id', ids)
          .order('id')
          .range(from, to)
      )
      for (const r of rows) {
        const cur = best.get(r.product_id)
        if (r.url && (!cur || rank(r) < rank(cur))) best.set(r.product_id, r)
      }
    }
  } catch (err) {
    console.error('[inventory] images error:', err)
  }
  return new Map(Array.from(best, ([id, r]) => [id, r.url]))
}

/** Pending pieces per variant key. */
export function pendingByKey(pieces: PendingPiece[]): Map<string, { qty: number; orders: Set<string> }> {
  const map = new Map<string, { qty: number; orders: Set<string> }>()
  for (const p of pieces) {
    const cur = map.get(p.key) ?? { qty: 0, orders: new Set<string>() }
    cur.qty += p.quantity
    if (p.order_number) cur.orders.add(p.order_number)
    map.set(p.key, cur)
  }
  return map
}

/** The counting sheet for some products: website, pending and expected per variant. */
export async function buildCountSheet(products: { id: string; name: string; category_id: string | null }[]): Promise<CountSheet> {
  const loaded_at = new Date().toISOString()
  const ids = products.map((p) => p.id)
  if (ids.length === 0) return { products: [], loaded_at }

  // Variants are read BEFORE pending orders: an order placed in between is then
  // counted in pending while its deduction is not yet in the website number, so
  // expected can only come out one piece high, never silently low. The approve
  // step re-checks everything anyway.
  const imagesPromise = loadMainImages(ids) // never rejects
  const variants = await loadVariants(ids)
  const pieces = await loadPendingPieces(ids)
  const images = await imagesPromise
  const pending = pendingByKey(pieces)

  const byProduct = new Map<string, VariantRow[]>()
  for (const v of variants) {
    if (!byProduct.has(v.product_id)) byProduct.set(v.product_id, [])
    byProduct.get(v.product_id)!.push(v)
  }

  const known = new Set(variants.map((v) => variantKey(v.product_id, v.color, v.size)))

  const sheet: CountProduct[] = products.map((p) => {
    const vs = (byProduct.get(p.id) ?? [])
      .map((v) => {
        const key = variantKey(v.product_id, v.color, v.size)
        const pend = pending.get(key)
        const website = Number(v.quantity ?? 0)
        const pendingQty = pend?.qty ?? 0
        return {
          variant_id: v.id,
          color: (v.color || '').trim(),
          size: Number(v.size || 0),
          website,
          pending: pendingQty,
          expected: expectedOnShelf(website, pendingQty),
          pending_orders: pend ? Array.from(pend.orders).sort() : [],
        }
      })
      .sort((a, b) => a.color.localeCompare(b.color, 'ar') || a.size - b.size)

    const unmatched: CountProduct['unmatched'] = pieces
      .filter((x) => x.product_id === p.id && !known.has(x.key))
      .map((x) => ({ color: x.color, size: x.size, quantity: x.quantity, order_number: x.order_number }))

    return { id: p.id, name: p.name.trim(), category_id: p.category_id, image: images.get(p.id) ?? null, variants: vs, unmatched }
  })

  return { products: sheet, loaded_at }
}
