import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { Currency } from '@/types'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Clean currency formatting (no labels)
export function formatCurrency(amount: number, currency: Currency): string {
  if (currency === 'USD') {
    return new Intl.NumberFormat('en-US', {
      style:    'currency',
      currency: 'USD',
      maximumFractionDigits: 2,
    }).format(amount)
  }
  return new Intl.NumberFormat('ar-SY', {
    maximumFractionDigits: 0,
  }).format(amount) + ' ل.س'
}

// Format price with currency (includes label for SYP)
export function formatPrice(amount: number, currency: Currency): string {
  if (currency === 'USD') {
    return formatCurrency(amount, 'USD')
  }
  return 'السعر : ' + formatCurrency(amount, 'SYP')
}

// Generate slug from Arabic text using transliteration
export function generateSlug(text: string): string {
  const arabicToLatin: Record<string, string> = {
    'ا': 'a', 'أ': 'a', 'إ': 'e', 'آ': 'a', 'ب': 'b', 'ت': 't', 'ث': 'th',
    'ج': 'j', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'dh', 'ر': 'r', 'ز': 'z',
    'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a',
    'غ': 'gh', 'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n',
    'ه': 'h', 'و': 'w', 'ي': 'y', 'ى': 'a', 'ة': 'h', 'ء': '', 'ئ': 'y',
    'ؤ': 'w', 'لا': 'la', ' ': '-',
  }

  let slug = text
    .trim()
    .split('')
    .map(char => arabicToLatin[char] ?? char)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')

  return slug || Buffer.from(text).toString('base64').slice(0, 20)
}

// Generate order number: KZ-XXXX
export function generateOrderNumber(): string {
  const digits = Math.floor(1000 + Math.random() * 9000).toString()
  return `KZ-${digits}`
}

// Discount percentage
export function getDiscountPercent(original: number, discounted: number): number {
  return Math.round((1 - discounted / original) * 100)
}

// Stock status label (Arabic)
export const STOCK_STATUS_LABELS: Record<string, string> = {
  in_stock:    'متوفر',
  low_stock:   'كمية محدودة',
  out_of_stock: 'نفذ',
}

export const ORDER_STATUS_LABELS: Record<string, string> = {
  pending:   'قيد الانتظار',
  confirmed: 'مؤكد',
  shipped:   'تم الشحن',
  delivered: 'تم التوصيل',
  cancelled: 'ملغي',
}

export const SHIPPING_LABELS: Record<string, string> = {
  'karam':   'كرم (Karam)',
  'qadmous': 'قدموس (Qadmous)',
  'masarat': 'مسارات (Masarat)',
  'delivery': '\uD83D\uDE80 توصيل عادي (حلب)',
  'regular_delivery': '\uD83D\uDE80 توصيل عادي (حلب)',
  'pickup': '\uD83D\uDCCD استلام من المكتب (حلب)',
  'shipping': '\uD83D\uDCE6 شحن للمحافظات',
}

/**
 * Human name for a shipping company slug: DB name → legacy static label → fallback.
 * Auto-generated slugs from the admin panel ("shipping-xxxx") are never shown raw.
 */
export function resolveShippingName(
  slug: string | null | undefined,
  names?: Record<string, string> | null,
  fallback = 'شحن للمحافظات',
): string {
  if (!slug) return fallback
  const name = names?.[slug] || SHIPPING_LABELS[slug]
  if (name) return name
  if (/^shipping-[a-z0-9]+$/i.test(slug)) return fallback
  return slug
}

// Truncate text
export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  return text.slice(0, maxLength).trimEnd() + '...'
}

// Format date in Arabic (Syrian Timezone)
export function formatDate(dateStr: string | Date): string {
  try {
    const date = typeof dateStr === 'string' ? new Date(dateStr) : dateStr
    return date.toLocaleDateString('ar-SY', {
      timeZone: 'Asia/Damascus',
      year: 'numeric', month: 'long', day: 'numeric',
    })
  } catch (e) {
    const date = typeof dateStr === 'string' ? new Date(dateStr) : dateStr
    return date.toLocaleDateString('ar-SY', {
      year: 'numeric', month: 'long', day: 'numeric',
    })
  }
}

// Format date and time in Arabic (Syrian Timezone)
export function formatDateTime(dateStr: string | Date): string {
  try {
    const date = typeof dateStr === 'string' ? new Date(dateStr) : dateStr
    return date.toLocaleString('ar-SY', {
      timeZone: 'Asia/Damascus',
      year: 'numeric', month: 'long', day: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true
    })
  } catch (e) {
    const date = typeof dateStr === 'string' ? new Date(dateStr) : dateStr
    return date.toLocaleString('ar-SY', {
      year: 'numeric', month: 'long', day: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true
    })
  }
}

// Get date parts adjusted to Syria timezone (Asia/Damascus)
export function getSyriaDateParts(dateInput: string | Date | number) {
  const date = new Date(dateInput)
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Damascus',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false
    })
    const parts = formatter.formatToParts(date)
    const partMap = Object.fromEntries(parts.map(p => [p.type, p.value]))
    return {
      year: parseInt(partMap.year),
      month: parseInt(partMap.month) - 1, // 0-indexed to match JS getMonth()
      day: parseInt(partMap.day),
      hour: parseInt(partMap.hour),
      minute: parseInt(partMap.minute),
      second: parseInt(partMap.second),
    }
  } catch (e) {
    return {
      year: date.getFullYear(),
      month: date.getMonth(),
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds(),
    }
  }
}

// The "new" (وصل حديثاً) tag is set by hand in the admin, but it only shows for
// NEW_TAG_DAYS after it was turned on (products.new_tag_since; the day the
// product was added when that is empty or older) — then it disappears on its own.
// Ticking it again on an old, re-stocked model makes it new for another NEW_TAG_DAYS.
// The tag itself stays in the database (the admin still sees it ticked); it is
// only hidden from customers: badges, and the "new arrivals" lists/filters.
export const NEW_TAG_DAYS = 15

export function isNewProduct(createdAt: string | null | undefined, newTagSince?: string | null): boolean {
  const times = [createdAt, newTagSince]
    .map((d) => (d ? new Date(d).getTime() : NaN))
    .filter((t) => !Number.isNaN(t))
  if (times.length === 0) return false
  return (Date.now() - Math.max(...times)) / (1000 * 60 * 60 * 24) <= NEW_TAG_DAYS
}

/** Tags as customers should see them: drops an expired "new" tag. */
export function visibleTags<T extends string>(
  tags: T[] | null | undefined,
  createdAt: string | null | undefined,
  newTagSince?: string | null,
): T[] {
  return (tags ?? []).filter((t) => t !== 'new' || isNewProduct(createdAt, newTagSince))
}

/** Product ids carrying any of `tags`, ignoring "new" tags that have expired. */
export async function productIdsForTags(
  client: { from: (table: string) => any },
  tags: string[],
): Promise<string[]> {
  if (tags.length === 0) return []
  const { data } = await client
    .from('product_tags')
    // products(*) rather than named columns: still works before
    // supabase/add_new_tag_since.sql has added new_tag_since.
    .select('product_id, tag, products(*)')
    .in('tag', tags)
  type P = { created_at: string; new_tag_since?: string | null }
  const ids = new Set<string>()
  for (const row of (data ?? []) as { product_id: string; tag: string; products: P | P[] | null }[]) {
    const product = Array.isArray(row.products) ? row.products[0] : row.products
    if (row.tag === 'new' && !isNewProduct(product?.created_at, product?.new_tag_since)) continue
    ids.add(row.product_id)
  }
  return Array.from(ids)
}

const ARABIC_TO_ENGLISH: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
}

/**
 * Normalizes a phone number (especially Syrian ones) to a standard 9-digit format
 * (e.g., 0936... -> 936...)
 */
export function normalizePhone(phone: string): string {
  if (!phone) return '';
  
  // 1. Convert Arabic numerals to English numerals
  let clean = phone.replace(/[٠-٩]/g, match => ARABIC_TO_ENGLISH[match]);
  
  // 2. Remove all non-numeric characters
  clean = clean.replace(/\D/g, '');
  
  // Remove country code if present (+963 or 00963)
  if (clean.startsWith('963')) {
    clean = clean.substring(3);
  } else if (clean.startsWith('00963')) {
    clean = clean.substring(5);
  }
  
  // Remove leading zero
  if (clean.startsWith('0')) {
    clean = clean.substring(1);
  }
  return clean;
}

export function toArabicNumerals(num: number | string): string {
  const englishDigits = '0123456789'
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩'
  return String(num).replace(/[0-9]/g, (w) => arabicDigits[englishDigits.indexOf(w)])
}

const REVIEW_DATE_FORMAT = new Intl.DateTimeFormat('ar', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Damascus', numberingSystem: 'latn',
})

/**
 * "30 أكتوبر 2026" in Syria time. Pinned to one time zone so a client component renders
 * the same day the server did — formatting in the visitor's zone breaks hydration for
 * anything posted near midnight.
 */
export function formatReviewDate(iso: string): string {
  return REVIEW_DATE_FORMAT.format(new Date(iso))
}
