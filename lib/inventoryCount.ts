// ─────────────────────────────────────────────────────────────────────────────
// «الجرد» (inventory count): shared types and the one formula.
//
// How stock moves today (checked in the code, 17/12/2026):
//   • A store order and a normal staff order deduct `product_variants.quantity`
//     the moment they are placed (`reserve_stock`).
//   • A reservation (`is_reservation = true`) made after
//     supabase/add_reservation_stock.sql takes its pieces when it is created (may go
//     below zero); an older one deducts nothing until it is confirmed.
//   • Cancelling puts the pieces back; un-cancelling takes them again; editing an
//     order's items moves the difference; deleting with «إرجاع الكمية» puts back.
//   • Printing deducts nothing: the website number was already lowered at order
//     time. The shoe physically leaves the shelf only when the order is printed
//     and handed to the shipping company.
//
// So a shoe that was ordered but not printed yet is missing from the website
// number but still on the shelf:
//
//   pending  = pieces in orders with printed = false, status pending/confirmed,
//              and not a reservation, except the pieces a reservation took
//              (lib/reservationStock.ts)
//   expected = website quantity + pending          ← «المفروض على الرف»
//   approve  → website quantity = counted − pending (may be below zero: that is a
//              shortage, the same meaning as a confirmed reservation short on stock)
//
// Printed orders still marked pending/confirmed (old stuck ones) are NOT pending:
// their shoe has left the shelf. Order items carry no variant id, so they are
// matched to a variant by product + colour + size, like confirm-reservation does.
// ─────────────────────────────────────────────────────────────────────────────

export const INVENTORY_SQL_FILE = 'supabase/add_inventory_counts.sql'

/** Order statuses whose shoe is still on the shelf while the order is unprinted. */
export const PENDING_STATUSES = ['pending', 'confirmed'] as const

/** Same matching rule as confirm-reservation: trimmed colour (null = ''), numeric size (null = 0). */
export function variantKey(productId: string, color: string | null | undefined, size: number | string | null | undefined): string {
  return `${productId}|${(color || '').trim()}|${Number(size || 0)}`
}

/** «المفروض على الرف». */
export function expectedOnShelf(websiteQty: number, pendingQty: number): number {
  return websiteQty + pendingQty
}

/** The website number after «اعتماد الجرد». */
export function websiteAfterCount(counted: number, pendingQty: number): number {
  return counted - pendingQty
}

export interface CountVariant {
  variant_id: string
  color: string
  size: number
  /** product_variants.quantity right now (may be negative). */
  website: number
  /** Pieces in unprinted pending/confirmed non-reservation orders. */
  pending: number
  /** website + pending. */
  expected: number
  /** Order numbers holding the pending pieces. */
  pending_orders: string[]
}

export interface CountProduct {
  id: string
  name: string
  category_id: string | null
  /** Main photo, or null when the product has none. */
  image: string | null
  variants: CountVariant[]
  /** Pending pieces of this product whose colour/size matches no variant. */
  unmatched: { color: string; size: number; quantity: number; order_number: string }[]
}

export interface CountSheet {
  products: CountProduct[]
  /** When the numbers were read (ISO). */
  loaded_at: string
}

export interface CountHistoryRow {
  id: string
  scope_label: string
  product_count: number
  variant_count: number
  total_expected: number
  total_counted: number
  total_short: number
  total_over: number
  note: string | null
  counted_by_name: string | null
  created_at: string
}

export interface CountHistoryItem {
  product_name: string
  color: string
  size: number
  website_before: number
  pending_qty: number
  expected: number
  counted: number
  difference: number
  website_after: number
}

export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === 'PGRST205' || error.code === '42P01' || /does not exist|schema cache/i.test(error.message || '')
}
