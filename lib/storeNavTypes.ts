export interface NavCategory {
  id: string
  name_ar: string
  slug: string
}

export interface StoreNav {
  /** Every active category, for the mobile menu and the search box. */
  categories: NavCategory[]
  header: NavCategory[]
  footer: NavCategory[]
  couponsEnabled: boolean
}
