// Optional lines of the «نسخ الطلب» text. Each is null when the order has none,
// so the copied text of an ordinary order stays as it was.
import { formatCurrency } from './utils'

/** `amount` is the whole discount (discount_amount_*): coupon, loyalty, multi-piece and Sham Cash together. */
export function copyDiscountLine(amount: number | null | undefined, currency: 'SYP' | 'USD'): string | null {
  const value = Number(amount || 0)
  return value > 0 ? `الحسم: -${formatCurrency(value, currency)}` : null
}

export function copyNotesLine(notes: string | null | undefined): string | null {
  const text = (notes || '').trim()
  return text ? `ملاحظات: ${text}` : null
}
