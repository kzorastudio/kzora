// The one place that decides what counts as a sale.
//
// Staff enter an exchange / compensation piece at price 0. It is not a sale, so it
// must stay out of the sales totals (both currencies), the pieces sold and the
// number of sale orders. Every sales figure goes through this file, and both routes
// that save manual prices go through resolveManualPrices().

export type PricedLine = {
  quantity: number | string | null
  unit_price_syp: number | string | null
  unit_price_usd: number | string | null
}

type OrderMoney = {
  total_syp: number | string | null
  total_usd: number | string | null
  shipping_fee_syp?: number | string | null
  shipping_fee_usd?: number | string | null
}

const num = (v: unknown): number => Number(v) || 0

/**
 * Catalogue prices are always above 0 in both currencies, so a 0 in either one
 * marks an exchange. (Older exchanges kept the catalogue price in the currency
 * the order wasn't using.)
 */
export function isExchangeLine(line: PricedLine): boolean {
  return !(num(line.unit_price_syp) > 0 && num(line.unit_price_usd) > 0)
}

/** Every piece in the order is an exchange. An order without lines is not one. */
export function isExchangeOrder(lines: PricedLine[]): boolean {
  return lines.length > 0 && lines.every(isExchangeLine)
}

export function soldPieces(lines: PricedLine[]): number {
  return lines.reduce((s, l) => (isExchangeLine(l) ? s : s + num(l.quantity)), 0)
}

/** Price still attached to the order's exchange pieces: never paid, so never a sale. */
export function exchangeValue(lines: PricedLine[]): { syp: number; usd: number } {
  let syp = 0
  let usd = 0
  for (const l of lines) {
    if (!isExchangeLine(l)) continue
    syp += num(l.unit_price_syp) * num(l.quantity)
    usd += num(l.unit_price_usd) * num(l.quantity)
  }
  return { syp, usd }
}

/** Value of the goods sold in an order: total − shipping − exchange pieces. */
export function goodsSales(order: OrderMoney, lines: PricedLine[]): { syp: number; usd: number } {
  if (isExchangeOrder(lines)) return { syp: 0, usd: 0 }
  const ex = exchangeValue(lines)
  return {
    syp: Math.max(0, num(order.total_syp) - num(order.shipping_fee_syp) - ex.syp),
    usd: Math.max(0, num(order.total_usd) - num(order.shipping_fee_usd) - ex.usd),
  }
}

export function groupLinesByOrder<T extends PricedLine & { order_id: string }>(lines: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const l of lines) {
    const list = map.get(l.order_id)
    if (list) list.push(l)
    else map.set(l.order_id, [l])
  }
  return map
}

/**
 * Prices to save for a manually priced piece. Staff see and edit only the order's
 * currency, so that price decides:
 *  - 0 there → an exchange: 0 in both currencies.
 *  - above 0 there → a sale: a leftover 0 in the other currency goes back to the
 *    catalogue price, so the piece can't be mistaken for an exchange.
 */
export function resolveManualPrices(
  price: { syp: number; usd: number },
  catalogue: { syp: number; usd: number },
  orderCurrency: 'SYP' | 'USD'
): { syp: number; usd: number } {
  const shown = orderCurrency === 'USD' ? price.usd : price.syp
  if (!(shown > 0)) return { syp: 0, usd: 0 }
  return {
    syp: price.syp > 0 ? price.syp : catalogue.syp,
    usd: price.usd > 0 ? price.usd : catalogue.usd,
  }
}
