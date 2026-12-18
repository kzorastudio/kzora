// ─────────────────────────────────────────────────────────────────────────────
// Two store-owner settings that shape checkout, shared by the checkout page and
// POST /api/orders so the customer sees exactly what the server charges.
//
// 1. Sham Cash discount — a fixed SYP amount taken off the whole order, once,
//    when the customer pays by Sham Cash. Stacks with every other discount.
// 2. Order consent — a box the customer must tick before placing an order that
//    is shipped with a company (not home delivery, not office pickup).
//
// Both read optional homepage_settings columns: before
// supabase/add_sham_cash_discount_and_consent.sql has run they are simply
// absent, which means "off".
// ─────────────────────────────────────────────────────────────────────────────

type ExtrasSettings = {
  sham_cash_enabled?: boolean | null
  sham_cash_discount_enabled?: boolean | null
  sham_cash_discount_syp?: number | string | null
  sham_cash_stack_coupon?: boolean | null
  sham_cash_stack_loyalty?: boolean | null
  sham_cash_stack_multi?: boolean | null
  sham_cash_for_refused?: boolean | null
  order_consent_enabled?: boolean | null
  order_consent_text?: string | null
} | null | undefined

// صاحب المتجر بكلامه (مع تصحيح الهمزات والفواصل فقط)
export const DEFAULT_ORDER_CONSENT_TEXT =
  'أعلم جيداً أنه لا أستطيع فتح الطرد عند الاستلام بسبب سياسة الشحن، وشركة الأحذية مسؤولة عن التبديل أو الترجيع في حال سوء الصنع.'

/** The Sham Cash discount configured by the owner, in SYP (0 when off). */
export function configuredShamCashDiscountSyp(settings: ExtrasSettings): number {
  if (!settings?.sham_cash_enabled || !settings?.sham_cash_discount_enabled) return 0
  const amount = Math.round(Number(settings.sham_cash_discount_syp ?? 0))
  return Number.isFinite(amount) && amount > 0 ? amount : 0
}

/** Other discounts on the same order, used to apply the owner's stacking rules. */
export interface ShamCashContext {
  coupon?: boolean   // a coupon discount applies
  loyalty?: boolean  // the loyalty reward applies
  multi?: boolean    // a multi-item discount applies
  refused?: boolean  // this phone is flagged «رفض الاستلام»
}

// Each switch is on unless the owner turned it off (null = column not there yet).
const allowed = (v: boolean | null | undefined) => v !== false

/**
 * Why the Sham Cash discount does not apply to this order (Arabic, for the
 * customer), or null when it does. The owner chooses in the admin panel which
 * other discounts it stacks with; when it does not stack, the customer keeps
 * the other discount and loses this one.
 */
export function shamCashBlockReason(settings: ExtrasSettings, ctx: ShamCashContext = {}): string | null {
  if (ctx.refused && !allowed(settings?.sham_cash_for_refused)) return 'حسم شام كاش غير متاح لهذا الرقم'
  const blockers: string[] = []
  if (ctx.coupon && !allowed(settings?.sham_cash_stack_coupon)) blockers.push('الكوبون')
  if (ctx.loyalty && !allowed(settings?.sham_cash_stack_loyalty)) blockers.push('حسم الولاء')
  if (ctx.multi && !allowed(settings?.sham_cash_stack_multi)) blockers.push('حسم القطع المتعددة')
  return blockers.length ? `حسم شام كاش لا يُجمع مع ${blockers.join(' أو ')}` : null
}

/** The Sham Cash discount for this order, in SYP (0 unless paying by Sham Cash). */
export function shamCashDiscountSyp(
  settings: ExtrasSettings,
  paymentMethod: string | null | undefined,
  ctx: ShamCashContext = {},
): number {
  if (paymentMethod !== 'sham_cash') return 0
  if (shamCashBlockReason(settings, ctx)) return 0
  return configuredShamCashDiscountSyp(settings)
}

/** Converts a SYP discount to USD at this order's own SYP/USD ratio (as loyalty does). */
export function toUsdAtOrderRatio(amountSyp: number, subtotalSyp: number, subtotalUsd: number): number {
  if (amountSyp <= 0 || subtotalSyp <= 0) return 0
  return parseFloat((amountSyp * (subtotalUsd / subtotalSyp)).toFixed(2))
}

/** The acknowledgement text to show, or null when the owner has it switched off. */
export function orderConsentText(settings: ExtrasSettings): string | null {
  if (!settings?.order_consent_enabled) return null
  const text = (settings.order_consent_text ?? '').trim()
  return text || DEFAULT_ORDER_CONSENT_TEXT
}

/** The box is required only for orders shipped with a company. */
export function consentAppliesTo(deliveryType: string | null | undefined): boolean {
  return deliveryType === 'shipping'
}
