// ============================================================
// KZORA — TypeScript Types & Interfaces
// ============================================================

import type { AdminRole } from '@/lib/permissions'

// --- Database Row Types ---

export interface Category {
  id: string
  name_ar: string
  slug: string
  image_url: string
  image_public_id: string
  description: string
  sort_order: number
  show_in_header: boolean
  show_in_footer: boolean
  show_in_home: boolean
  header_order: number
  footer_order: number
  home_order: number
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface Product {
  id: string
  name: string
  slug: string
  description: string
  category_id: string | null
  price_syp: number
  price_usd: number
  discount_price_syp: number | null
  discount_price_usd: number | null
  mold_type: 'chinese' | 'normal' | 'wide'
  stock_status: 'in_stock' | 'low_stock' | 'out_of_stock'
  is_featured: boolean
  is_published: boolean
  sort_order: number
  view_count: number
  multi_discount_enabled: boolean
  multi_discount_2_items_syp: number
  multi_discount_2_items_usd: number
  multi_discount_3_plus_syp: number
  multi_discount_3_plus_usd: number
  // Optional short video shown in the product gallery (see supabase/add_product_video.sql)
  video_url?: string | null
  video_public_id?: string | null
  video_duration?: number | null
  video_position?: number | null // 0 = first, 1 = second, -1 = last
  /** When «وصل حديثاً» was last turned on (supabase/add_new_tag_since.sql). */
  new_tag_since?: string | null
  /** Computed by the database: the later of created_at and new_tag_since. Orders the store (supabase/add_product_listed_at.sql). */
  listed_at?: string
  created_at: string
  updated_at: string
}

export interface ProductImage {
  id: string
  product_id: string
  url: string
  public_id: string
  color_variant: string | null
  display_order: number | null
  is_main: boolean
  created_at: string
}

export interface ProductColor {
  id: string
  product_id: string
  name_ar: string
  hex_code: string
  swatch_url: string | null
  swatch_public_id: string | null
  is_available: boolean
}

export interface ProductSize {
  id: string
  product_id: string
  size: number
  is_available: boolean
}

export interface ProductVariant {
  id?: string
  product_id?: string
  color: string
  size: number
  quantity: number
}

export type ProductTag = 'new' | 'best_seller' | 'on_sale'

export interface ProductTagRow {
  id: string
  product_id: string
  tag: ProductTag
}

// Full product with all relations
export interface ProductFull extends Product {
  images: ProductImage[]
  colors: ProductColor[]
  sizes: { size: number; is_available: boolean }[]
  tags: ProductTag[]
  variants: ProductVariant[]
  category: Category | null
}

export type DeliveryType = 'delivery' | 'shipping'

export interface Order {
  id: string
  order_number: string
  customer_full_name: string
  customer_phone: string
  customer_governorate: string
  customer_address: string
  center_name: string | null
  delivery_type: DeliveryType
  shipping_company: string | null
  shipping_fee_syp: number
  shipping_fee_usd: number
  shipping_fee_determined: boolean
  coupon_code: string | null
  discount_amount_syp: number
  discount_amount_usd: number
  subtotal_syp: number
  subtotal_usd: number
  total_syp: number
  total_usd: number
  currency_used: 'SYP' | 'USD'
  payment_method: string
  payment_transaction_id: string | null
  status: OrderStatus
  loyalty_discount_syp: number
  loyalty_discount_usd: number
  /** Sham Cash prepayment discount (also counted inside discount_amount_*). Absent before the migration. */
  sham_cash_discount_syp?: number | null
  sham_cash_discount_usd?: number | null
  /** The pre-order acknowledgement the customer ticked, and when. */
  consent_text?: string | null
  consent_accepted_at?: string | null
  notes: string | null
  // Staff orders & bulk printing
  created_by_admin_id: string | null
  creator?: {
    id: string
    name: string
    role: string
  } | null
  // Ghost/reservation order. On confirmation it becomes a normal order.
  is_reservation: boolean
  // The reservation took its pieces from stock when it was created
  // (supabase/add_reservation_stock.sql, lib/reservationStock.ts). Older ones took
  // nothing and deduct on confirmation.
  reservation_stock_taken?: boolean
  printed: boolean
  printed_at: string | null
  printed_by_id: string | null
  /** «تم التحويل للشحن»: sent to the shipping company, label not printed yet (supabase/add_order_transferred.sql). */
  transferred_at?: string | null
  created_at: string
  updated_at: string
}

export type OrderStatus = 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled'

// Payload for staff-created orders (no loyalty, no coupons, no discounts).
// Prices are always resolved server-side from the database.
export interface CreateStaffOrderPayload {
  items: {
    product_id: string
    color: string | null
    size: number | null
    quantity: number
    // Optional manual price override (admin may sell at a custom price).
    // If omitted, the price is taken from the database.
    unit_price_syp?: number
    unit_price_usd?: number
  }[]
  customer: {
    full_name: string
    phone: string
    governorate: string
    address?: string | null
    center_name?: string | null
  }
  delivery_type: DeliveryType
  shipping_company?: string | null
  shipping_fee_syp?: number
  shipping_fee_usd?: number
  // When true the shipping fee is negotiated with the seller (4+ pieces shipping).
  shipping_fee_determined?: boolean
  // Multi-piece discount amount. Omitted = computed server-side from each product's
  // own settings; provided = manual override (lets the discount span different products).
  discount_syp?: number
  discount_usd?: number
  payment_method?: string
  currency_used: Currency
  notes?: string
  // Ghost/reservation order: does not deduct stock and allows out-of-stock sizes.
  is_reservation?: boolean
}

// Lightweight admin reference (for "created by" / "printed by" display)
export interface AdminRef {
  id: string
  name: string
  email?: string
}

// Per-employee performance summary (stats endpoint)
export interface StaffOrderStat {
  admin_id: string
  admin_name: string
  total_orders: number
  delivered_orders: number
  cancelled_orders: number
  total_sales_syp: number
  total_sales_usd: number
}

export interface OrderItem {
  id: string
  order_id: string
  product_id: string | null
  product_name: string
  product_image: string | null
  color: string | null
  size: number | null
  quantity: number
  unit_price_syp: number
  unit_price_usd: number
  product?: {
    id: string
    name: string
    category_id: string | null
    is_published: boolean
    category?: {
      id: string
      name_ar: string
      slug: string
    } | null
  } | null
}

export interface OrderStatusHistory {
  id: string
  order_id: string
  status: OrderStatus
  changed_at: string
}

export interface OrderFull extends Order {
  items: OrderItem[]
  status_history: OrderStatusHistory[]
}

export interface Coupon {
  id: string
  code: string
  type: 'percentage' | 'fixed_amount'
  value: number
  min_order_syp: number
  max_uses: number | null
  used_count: number
  expires_at: string | null
  is_active: boolean
  auto_generated: boolean
  created_at: string
  updated_at: string
}

export interface HeroSlide {
  id: string
  desktop_image_url: string
  desktop_image_public_id: string
  mobile_image_url: string | null
  mobile_image_public_id: string | null
  heading: string
  sub_text: string
  cta_text: string
  cta_link: string
  sort_order: number
  is_active: boolean
  heading_color: string
  accent_color: string
  subtext_color: string
  created_at: string
  updated_at: string
}

export interface HomepageSettings {
  id: string
  promo_banner_url: string | null
  promo_banner_public_id: string | null
  promo_banner_link: string | null
  promo_banner_active: boolean
  section_categories: boolean
  section_new_arrivals: boolean
  section_best_sellers: boolean
  section_promo_banner: boolean
  section_offers: boolean
  promo_banner_heading: string | null
  promo_banner_subtext: string | null
  promo_banner_button_text: string | null
  section_stats: boolean
  stat_customers_count: string | null
  stat_satisfaction_rate: string | null
  stat_returns_count: string | null
  stat_exchanges_count: string | null
  shipping_policy: string | null
  return_policy: string | null
  hero_badge_text: string | null
  hero_badge_color: string | null
  sham_cash_enabled: boolean
  sham_cash_number: string | null
  sham_cash_image_url: string | null
  sham_cash_public_id: string | null
  sham_cash_instructions: string | null
  /** Store-wide switch for discount codes; missing (column not added yet) means on. */
  coupons_enabled?: boolean
  /** Sham Cash discount, set by the store owner (SYP, once per order). */
  sham_cash_discount_enabled?: boolean
  sham_cash_discount_syp?: number
  sham_cash_stack_coupon?: boolean
  sham_cash_stack_loyalty?: boolean
  sham_cash_stack_multi?: boolean
  sham_cash_for_refused?: boolean
  /** Mandatory acknowledgement shown before placing a shipped order. */
  order_consent_enabled?: boolean
  order_consent_text?: string
  // Legacy fields (no longer used — discount is now per-product)
  discount_multi_items_enabled?: boolean
  discount_2_items_syp?: number
  discount_2_items_usd?: number
  discount_3_items_plus_syp?: number
  discount_3_items_plus_usd?: number
  // Shipping fees
  shipping_fee_1_piece_syp: number
  shipping_fee_1_piece_usd: number
  shipping_fee_2_pieces_syp: number
  shipping_fee_2_pieces_usd: number
  shipping_fee_3_plus_pieces_syp: number
  shipping_fee_3_plus_pieces_usd: number
  // Delivery fees (Flat or Quantity-based if needed)
  delivery_fee_syp: number
  delivery_fee_usd: number
  // Aleppo pickup from the delivery office (supabase/add_pickup_option.sql)
  pickup_enabled?: boolean
  pickup_fee_syp?: number
  pickup_fee_usd?: number
  pickup_location?: string
  delivery_fee_1_piece_syp: number
  delivery_fee_1_piece_usd: number
  delivery_fee_2_pieces_syp: number
  delivery_fee_2_pieces_usd: number
  delivery_fee_3_plus_pieces_syp: number
  delivery_fee_3_plus_pieces_usd: number
}

export interface StaticPage {
  id: string
  slug: string
  title: string
  content: string
  hero_image_url: string | null
  hero_image_public_id: string | null
  created_at: string
  updated_at: string
}

export interface Admin {
  id: string
  email: string
  name: string
  role: AdminRole
  created_at: string
}

export interface ProductReview {
  id: string
  product_id: string
  user_name: string
  rating: number
  comment: string | null
  is_published: boolean
  created_at: string
  updated_at: string
}

// --- Cart Types ---

export interface CartItem {
  id: string             // product id
  slug: string
  name: string
  image: string
  color: string | null
  color_hex: string | null
  size: number | null
  quantity: number
  price_syp: number
  price_usd: number
  discount_price_syp: number | null
  discount_price_usd: number | null
  mold_type: 'chinese' | 'normal' | 'wide'
  color_name?: string | null
  multi_discount_syp?: number
  max_stock?: number     // available stock for this color+size variant
  // Per-product multi-item discount settings
  multi_discount_enabled?: boolean
  multi_discount_2_items_syp?: number
  multi_discount_2_items_usd?: number
  multi_discount_3_plus_syp?: number
  multi_discount_3_plus_usd?: number
}

// --- Currency ---
export type Currency = 'SYP' | 'USD'

// --- API Payloads ---

export interface CreateProductPayload {
  name: string
  description: string
  category_id: string | null
  price_syp: number
  price_usd: number
  discount_price_syp?: number | null
  discount_price_usd?: number | null
  mold_type: 'chinese' | 'normal' | 'wide'
  stock_status: 'in_stock' | 'low_stock' | 'out_of_stock'
  is_featured: boolean
  is_published: boolean
  sort_order: number
  multi_discount_enabled?: boolean
  multi_discount_2_items_syp?: number
  multi_discount_2_items_usd?: number
  multi_discount_3_plus_syp?: number
  multi_discount_3_plus_usd?: number
  video_url?: string | null
  video_public_id?: string | null
  video_duration?: number | null
  video_position?: number
  images: { url: string; public_id: string; color_variant?: string | null; display_order: number; is_main: boolean }[]
  colors: { name_ar: string; hex_code: string; swatch_url?: string; swatch_public_id?: string; is_available: boolean }[]
  sizes: { size: number; is_available: boolean }[]
  tags: ProductTag[]
  variants: { color: string; size: number; quantity: number }[]
}

export interface CreateOrderPayload {
  items: {
    product_id: string
    product_name: string
    product_image: string | null
    color: string | null
    size: number | null
    quantity: number
    unit_price_syp: number
    unit_price_usd: number
  }[]
  customer: {
    full_name: string
    phone: string
    governorate: string
    address: string
    center_name?: string | null
  }
  delivery_type: DeliveryType
  shipping_company?: string | null
  payment_method: string
  payment_transaction_id?: string
  shipping_fee_determined?: boolean
  coupon_code?: string
  currency_used: Currency
  notes?: string
  /** معرّفات فيس بوك من المتصفح — احتياط إن لم تصل الكوكيز مع الطلب */
  fbp?: string
  fbc?: string
  /** The customer ticked the pre-order acknowledgement (required when it is on). */
  consent_accepted?: boolean
}

export interface CouponValidationResult {
  valid: boolean
  coupon?: Coupon
  discount_syp?: number
  discount_usd?: number
  message?: string
}

// --- Filter/Query Params ---

export interface ProductFilters {
  category?: string
  tag?: ProductTag
  search?: string
  sort?: 'newest' | 'price_asc' | 'price_desc' | 'most_viewed'
  size?: number
  color?: string
  min_price?: number
  max_price?: number
  on_sale?: boolean
  page?: number
  limit?: number
}

// --- Cloudinary ---
export interface CloudinaryUploadResult {
  url: string
  public_id: string
  secure_url: string
  width: number
  height: number
  format: string
}

// --- UI State ---
export interface ToastMessage {
  id: string
  type: 'success' | 'error' | 'info'
  message: string
}
