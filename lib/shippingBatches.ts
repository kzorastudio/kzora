// ─────────────────────────────────────────────────────────────────────────────
// Shipping batches (دفعات الشحن) — pure helpers shared by the API and the admin UI.
//
// When orders are printed, each one is saved as a snapshot (what the shipping
// company received). Later the live order is compared with the last state the
// company was told about, and only real differences are listed:
// cancellations, the amount the courier collects, pieces, and address/phone.
//
// No database access here, so it runs on both the server and the client.
// ─────────────────────────────────────────────────────────────────────────────

import { PICKUP_SLUG } from './pickup'

export interface SnapshotItem {
  product_id: string | null
  product_name: string
  color: string | null
  size: number | null
  quantity: number
}

export interface OrderSnapshot {
  v: 1
  order_number: string
  customer_full_name: string
  customer_phone: string
  customer_governorate: string
  customer_address: string
  center_name: string
  shipping_company: string
  status: string
  payment_method: string
  currency_used: string
  total_syp: number
  total_usd: number
  /** What the courier collects (0 when prepaid) — same rule as the printed label. */
  amount_to_collect: number
  items: SnapshotItem[]
  /** Set only on a reported baseline: the order was deleted and the company was told. */
  deleted?: boolean
}

/** Minimal order shape the snapshot needs (a DB row with its order_items). */
export interface SnapshotSource {
  order_number: string
  customer_full_name?: string | null
  customer_phone?: string | null
  customer_governorate?: string | null
  customer_address?: string | null
  center_name?: string | null
  shipping_company?: string | null
  delivery_type?: string | null
  status?: string | null
  payment_method?: string | null
  payment_status?: string | null
  currency_used?: string | null
  subtotal_syp?: number | null
  subtotal_usd?: number | null
  discount_amount_syp?: number | null
  discount_amount_usd?: number | null
  shipping_fee_syp?: number | null
  shipping_fee_usd?: number | null
  total_syp?: number | null
  total_usd?: number | null
  items?: {
    product_id?: string | null
    product_name?: string | null
    color?: string | null
    size?: number | null
    quantity?: number | null
  }[] | null
}

/**
 * Amount the courier collects. Mirrors `computeTotals` in
 * app/admin/orders/print/ReceiptLabel.tsx (a client file, so it can't be imported
 * from route handlers) — keep the two in step.
 */
export function amountToCollect(o: SnapshotSource): number {
  const usd = o.currency_used === 'USD'
  const sub = Number((usd ? o.subtotal_usd : o.subtotal_syp) || 0)
  const ship = Number((usd ? o.shipping_fee_usd : o.shipping_fee_syp) || 0)
  const discount = Number((usd ? o.discount_amount_usd : o.discount_amount_syp) || 0)
  const isAleppo = o.customer_governorate === 'حلب' || o.delivery_type === 'delivery'
  const orderTotal = isAleppo ? Math.max(0, sub - discount + ship) : Math.max(0, sub - discount)
  const isPrepaid = o.payment_method === 'sham_cash' || o.payment_status === 'paid'
  return isPrepaid ? 0 : orderTotal
}

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v))

export function buildSnapshot(o: SnapshotSource): OrderSnapshot {
  return {
    v: 1,
    order_number: s(o.order_number),
    customer_full_name: s(o.customer_full_name),
    customer_phone: s(o.customer_phone),
    customer_governorate: s(o.customer_governorate),
    customer_address: s(o.customer_address),
    center_name: s(o.center_name),
    shipping_company: s(o.shipping_company),
    status: s(o.status),
    payment_method: s(o.payment_method) || 'cod',
    currency_used: s(o.currency_used) || 'SYP',
    total_syp: Number(o.total_syp || 0),
    total_usd: Number(o.total_usd || 0),
    amount_to_collect: amountToCollect(o),
    items: (o.items ?? [])
      .map((it) => ({
        product_id: it.product_id ?? null,
        product_name: s(it.product_name),
        color: it.color ? s(it.color) : null,
        size: it.size ?? null,
        quantity: Number(it.quantity || 0),
      }))
      .sort((a, b) => itemKey(a).localeCompare(itemKey(b))),
  }
}

/** Snapshot meaning "deleted, and the company knows" — the baseline after reporting a deletion. */
export function deletedBaseline(base: OrderSnapshot): OrderSnapshot {
  return { ...base, deleted: true }
}

// ─── Diff ────────────────────────────────────────────────────────────────────

export type ChangeKind = 'cancelled' | 'deleted' | 'money' | 'items' | 'contact' | 'company'

export interface OrderChange {
  kind: ChangeKind
  /** One line in Arabic, e.g. «من 4,000 إلى 4,400 ل.س». Empty for cancel/delete. */
  detail: string
}

export const CHANGE_LABELS: Record<ChangeKind, { icon: string; label: string }> = {
  cancelled: { icon: '❌', label: 'إلغاء' },
  deleted:   { icon: '❌', label: 'إلغاء (حُذف الطلب)' },
  money:     { icon: '💰', label: 'تعديل مبلغ الحوالة' },
  items:     { icon: '🔄', label: 'تعديل قطع' },
  contact:   { icon: '📍', label: 'تعديل عنوان أو هاتف' },
  company:   { icon: '🚚', label: 'تغيير شركة الشحن' },
}

function itemKey(it: SnapshotItem): string {
  return `${it.product_id || it.product_name}|${it.color ?? ''}|${it.size ?? ''}`
}

function itemText(it: SnapshotItem, qty: number): string {
  const parts = [it.product_name, it.color, it.size != null ? String(it.size) : null].filter(Boolean)
  return parts.join(' ') + (qty > 1 ? ` (×${qty})` : '')
}

export function formatAmount(n: number, currency: string): string {
  return `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${currency === 'USD' ? '$' : 'ل.س'}`
}

/**
 * Differences between what the shipping company knows (`base`) and the order now
 * (`current`, null when the order no longer exists). Status moves such as
 * shipped → delivered are not changes; only a cancellation is.
 */
export function diffSnapshots(base: OrderSnapshot, current: OrderSnapshot | null): OrderChange[] {
  if (!current) return base.deleted ? [] : [{ kind: 'deleted', detail: '' }]
  if (current.status === 'cancelled') {
    return base.status === 'cancelled' ? [] : [{ kind: 'cancelled', detail: '' }]
  }

  const changes: OrderChange[] = []

  // A cancelled order brought back is a new order for the company to handle.
  if (base.status === 'cancelled' || base.deleted) {
    changes.push({ kind: 'items', detail: 'أُعيد تفعيل الطلب بعد إلغائه' })
  }

  if (current.shipping_company !== base.shipping_company) {
    changes.push({ kind: 'company', detail: 'نُقل إلى شركة أخرى' })
  }

  // Money: what the courier collects, including a switch to/from prepaid.
  if (
    current.amount_to_collect !== base.amount_to_collect ||
    current.currency_used !== base.currency_used
  ) {
    const from = formatAmount(base.amount_to_collect, base.currency_used)
    const to = formatAmount(current.amount_to_collect, current.currency_used)
    const prepaidNow = current.payment_method === 'sham_cash' && base.payment_method !== 'sham_cash'
    changes.push({
      kind: 'money',
      detail: prepaidNow ? `صار مدفوعاً مسبقاً (شام كاش): من ${from} إلى ${to}` : `من ${from} إلى ${to}`,
    })
  }

  // Pieces: compare quantities per product + color + size.
  const qty = (list: SnapshotItem[]) => {
    const m = new Map<string, { it: SnapshotItem; q: number }>()
    for (const it of list) {
      const k = itemKey(it)
      const e = m.get(k)
      if (e) e.q += it.quantity
      else m.set(k, { it, q: it.quantity })
    }
    return m
  }
  const before = qty(base.items)
  const after = qty(current.items)
  const removed: string[] = []
  const added: string[] = []
  before.forEach(({ it, q }, k) => {
    const now = after.get(k)?.q ?? 0
    if (now < q) removed.push(itemText(it, q - now))
  })
  after.forEach(({ it, q }, k) => {
    const was = before.get(k)?.q ?? 0
    if (q > was) added.push(itemText(it, q - was))
  })
  if (removed.length || added.length) {
    const parts: string[] = []
    if (removed.length) parts.push(`حُذف ${removed.join('، ')}`)
    if (added.length) parts.push(`أُضيف ${added.join('، ')}`)
    changes.push({ kind: 'items', detail: parts.join('، و') })
  }

  // Address / phone / name.
  const contact: string[] = []
  const field = (label: string, a: string, b: string) => {
    if (a !== b) contact.push(`${label}: ${b || '—'} (كان ${a || '—'})`)
  }
  field('الاسم', base.customer_full_name, current.customer_full_name)
  field('الهاتف', base.customer_phone, current.customer_phone)
  field('المحافظة', base.customer_governorate, current.customer_governorate)
  field('المركز', base.center_name, current.center_name)
  field('العنوان', base.customer_address, current.customer_address)
  if (contact.length) changes.push({ kind: 'contact', detail: contact.join('، ') })

  return changes
}

// ─── Courier message ─────────────────────────────────────────────────────────

export interface ChangedOrder {
  /** shipping_batch_orders.id */
  entry_id: string
  batch_id: string
  batch_number: number
  batch_created_at: string
  shipping_company: string
  order_id: string | null
  order_number: string
  customer_full_name: string
  changes: OrderChange[]
}

const DAMASCUS = 'Asia/Damascus'

/** «الثلاثاء 16/12، الساعة 12:26 م» in Damascus time. */
export function formatBatchDate(iso: string): string {
  const d = new Date(iso)
  const weekday = d.toLocaleDateString('ar-SY-u-nu-latn', { weekday: 'long', timeZone: DAMASCUS })
  const day = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', timeZone: DAMASCUS })
  const time = d.toLocaleTimeString('ar-SY-u-nu-latn', { hour: 'numeric', minute: '2-digit', timeZone: DAMASCUS })
  return `${weekday} ${day}، الساعة ${time}`
}

/** One line per change, ready for WhatsApp. */
export function changeLine(o: ChangedOrder, c: OrderChange): string {
  const { icon, label } = CHANGE_LABELS[c.kind]
  return `${icon} ${label}: ${o.customer_full_name} (${o.order_number})${c.detail ? `، ${c.detail}` : ''}`
}

/** WhatsApp text for the shipping clerk, grouped by batch. */
export function buildCourierMessage(companyName: string, orders: ChangedOrder[]): string {
  if (orders.length === 0) return ''
  const byBatch = new Map<string, ChangedOrder[]>()
  for (const o of orders) {
    const list = byBatch.get(o.batch_id) ?? []
    list.push(o)
    byBatch.set(o.batch_id, list)
  }
  const blocks: string[] = [`تعديلات على طلبات ${companyName.trim()}:`]
  // Oldest batch first, the order the clerk received them in.
  const batches = Array.from(byBatch.values()).sort(
    (a, b) => new Date(a[0].batch_created_at).getTime() - new Date(b[0].batch_created_at).getTime()
  )
  for (const list of batches) {
    const first = list[0]
    const lines = [`\nدفعة رقم ${first.batch_number} (${formatBatchDate(first.batch_created_at)})`]
    for (const o of list) for (const c of o.changes) lines.push(changeLine(o, c))
    blocks.push(lines.join('\n'))
  }
  return blocks.join('\n')
}

// ─── Companies ───────────────────────────────────────────────────────────────

/** Card/batch key for an order with no shipping company saved (old or odd rows). */
export const NO_COMPANY = 'unknown'

/** The one rule for which card / batch an order belongs to. */
export function companyOf(o: { shipping_company?: string | null }): string {
  return o.shipping_company?.trim() || NO_COMPANY
}

/** Fixed slugs that are not rows in shipping_methods. */
export const LOCAL_COMPANIES: { slug: string; name: string }[] = [
  { slug: 'delivery', name: 'توصيل عادي (حلب)' },
  { slug: PICKUP_SLUG, name: 'استلام من المكتب (حلب)' },
  { slug: NO_COMPANY, name: 'بدون شركة شحن' },
]

/** The PostgREST/Postgres error for a table that does not exist yet. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === 'PGRST205' || error.code === '42P01' || /does not exist|schema cache/i.test(error.message || '')
}

export const BATCHES_SQL_FILE = 'supabase/add_shipping_batches.sql'

/** Adds orders.transferred_at («تم التحويل للشحن»). */
export const TRANSFER_SQL_FILE = 'supabase/add_order_transferred.sql'

// ─── What counts as «جاهز للإرسال» (the store owner chooses) ─────────────────

/** confirmed = «مؤكد» only · staff = «مؤكد» + manual (staff) orders even when
 *  «قيد الانتظار» · all = every unprinted order. */
export type ReadyMode = 'confirmed' | 'staff' | 'all'
export const DEFAULT_READY_MODE: ReadyMode = 'confirmed'
export const READY_MODE_SQL_FILE = 'supabase/add_batch_ready_mode.sql'

export const READY_MODES: { value: ReadyMode; title: string; text: string }[] = [
  {
    value: 'confirmed',
    title: 'الطلبات المؤكدة فقط',
    text: 'يُطبع الطلب فقط بعد أن تغيّر حالته إلى «مؤكد». الأكثر أماناً، لكن يجب تأكيد كل طلب قبل طباعته، حتى الطلبيات اليدوية.',
  },
  {
    value: 'staff',
    title: 'المؤكدة + الطلبيات اليدوية',
    text: 'الطلبية اليدوية تُطبع مباشرة لأن الموظف أخذها بنفسه من الزبون. وطلب الموقع لا يُطبع إلا بعد تأكيده (بعد الاتصال بالزبون).',
  },
  {
    value: 'all',
    title: 'كل طلب لم يُطبع',
    text: 'كل طلب جديد يُطبع، مؤكداً كان أو «قيد الانتظار»، من الموقع أو يدوي. الأسرع، لكن قد يُرسل طلب موقع لم يتصل به أحد.',
  },
]

export function isReadyMode(v: unknown): v is ReadyMode {
  return v === 'confirmed' || v === 'staff' || v === 'all'
}

/** A manual order made by staff in the admin (not from the website). */
export function isStaffOrder(o: { created_by_admin_id?: string | null }): boolean {
  return !!o.created_by_admin_id
}

/** Ready to send under `mode` (the order is already unprinted, pending or confirmed). */
export function isReadyOrder(o: { status: string; created_by_admin_id?: string | null }, mode: ReadyMode): boolean {
  if (o.status === 'confirmed') return true
  if (o.status !== 'pending') return false
  return mode === 'all' || (mode === 'staff' && isStaffOrder(o))
}
