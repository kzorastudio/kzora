// Dollar-rate pricing: pure math shared by the admin pricing page (preview) and
// its apply route (validation). Nothing here writes; prices change only when the
// store owner presses «تطبيق» after seeing the preview.
// Table/columns: supabase/add_dollar_pricing.sql.

export const PRICING_SQL_FILE = 'supabase/add_dollar_pricing.sql'

export const ROUNDING_OPTIONS = [1, 5, 10, 25, 50, 100] as const
export const DEFAULT_ROUNDING = 10

export interface PriceFields {
  price_usd: number
  price_syp: number
  discount_price_usd: number | null
  discount_price_syp: number | null
}

export interface PricingProduct extends PriceFields {
  id: string
  name: string
  slug: string
  category_id: string | null
  is_published: boolean
}

/** How the dollar price changes: keep it, set it to a value, or move it by a percent. */
export type UsdChange =
  | { kind: 'keep' }
  | { kind: 'set'; value: number }
  | { kind: 'percent'; value: number }

/** One product's proposed change. */
export interface PriceProposal {
  id: string
  before: PriceFields
  after: PriceFields
}

export function roundTo(n: number, step: number): number {
  const s = step > 0 ? step : 1
  return Math.round(n / s) * s
}

const cents = (n: number) => Math.round(n * 100) / 100

/**
 * The new prices for one product. The lira price is the (new) dollar price × rate,
 * rounded. A discount keeps the same percentage off: it moves by the same factor as
 * the price. A discount that would no longer be below the price, or that is set in only
 * one currency, makes the proposal null so the owner sees it and fixes that product by hand.
 * Products without a dollar price are skipped (null).
 */
export function proposePrice(p: PriceFields, change: UsdChange, rate: number, rounding: number): PriceFields | null {
  if (!(p.price_usd > 0) || !(rate > 0)) return null
  let usd = p.price_usd
  if (change.kind === 'set') usd = change.value
  else if (change.kind === 'percent') usd = p.price_usd * (1 + change.value / 100)
  usd = cents(usd)
  if (!(usd > 0)) return null
  const factor = usd / p.price_usd

  const syp = roundTo(usd * rate, rounding)
  let dUsd: number | null = null
  let dSyp: number | null = null
  // A discount set in only one currency can't be recomputed safely: leave the product alone.
  const hasDUsd = p.discount_price_usd != null && p.discount_price_usd > 0
  const hasDSyp = p.discount_price_syp != null && p.discount_price_syp > 0
  if (hasDUsd !== hasDSyp) return null
  if (hasDUsd) {
    dUsd = cents(p.discount_price_usd! * factor)
    dSyp = roundTo(dUsd * rate, rounding)
    if (!(dUsd < usd) || !(dSyp < syp) || dSyp <= 0) return null
  }
  return { price_usd: usd, price_syp: syp, discount_price_usd: dUsd, discount_price_syp: dSyp }
}

export function samePrices(a: PriceFields, b: PriceFields): boolean {
  return a.price_usd === b.price_usd && a.price_syp === b.price_syp &&
    (a.discount_price_usd ?? null) === (b.discount_price_usd ?? null) &&
    (a.discount_price_syp ?? null) === (b.discount_price_syp ?? null)
}

/** Server-side sanity check of a proposal before it is written. */
export function validPrices(p: PriceFields): boolean {
  const ok = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0
  if (!ok(p.price_usd) || !ok(p.price_syp)) return false
  const hasDu = p.discount_price_usd != null
  const hasDs = p.discount_price_syp != null
  if (hasDu && !(ok(p.discount_price_usd) && p.discount_price_usd! < p.price_usd)) return false
  if (hasDs && !(ok(p.discount_price_syp) && p.discount_price_syp! < p.price_syp)) return false
  return true
}

export function pickPrices(row: any): PriceFields {
  const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))
  return {
    price_usd: Number(row.price_usd) || 0,
    price_syp: Number(row.price_syp) || 0,
    discount_price_usd: num(row.discount_price_usd),
    discount_price_syp: num(row.discount_price_syp),
  }
}
