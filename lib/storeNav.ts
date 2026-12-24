// Category menus and the discount-code switch for every page. Server only.
//
// The header, footer, mobile menu, search box and cart used to ask the database
// for these from every visitor's browser on every page. The root layout now reads
// them once (cached) and hands them down through StoreNavProvider. Saving a
// category, the navigation or the settings refreshes them at once.

import { revalidatePath, revalidateTag, unstable_cache } from 'next/cache'
import { supabase, supabaseAdmin } from './supabase'
import type { NavCategory, StoreNav } from './storeNavTypes'

const STORE_NAV_TAG = 'store-nav'

const pick = (c: NavCategory): NavCategory => ({ id: c.id, name_ar: c.name_ar, slug: c.slug })

const getCachedStoreNav = unstable_cache(
  async (): Promise<StoreNav> => {
    const active = () => supabase.from('categories').select('id, name_ar, slug').eq('is_active', true)
    const [all, header, footer, settings] = await Promise.all([
      active().order('sort_order', { ascending: true }),
      active().eq('show_in_header', true).order('header_order', { ascending: true }),
      active().eq('show_in_footer', true).order('footer_order', { ascending: true }),
      supabaseAdmin.from('homepage_settings').select('*').limit(1).maybeSingle(),
    ])
    // Throwing keeps a failed or empty read out of the cache.
    const error = all.error || header.error || footer.error || settings.error
    if (error) throw error
    const categories = (all.data ?? []).map(pick)
    if (categories.length === 0) throw new Error('no active categories')

    return {
      categories,
      // Nothing marked for the header/footer: show the first active categories.
      header: header.data?.length ? header.data.map(pick) : categories.slice(0, 4),
      footer: footer.data?.length ? footer.data.map(pick) : categories.slice(0, 6),
      couponsEnabled: (settings.data as { coupons_enabled?: boolean } | null)?.coupons_enabled !== false,
    }
  },
  ['store-nav'],
  { revalidate: 3600, tags: [STORE_NAV_TAG] }
)

/** Null when the read fails: the menus then load the categories in the browser, as before. */
export async function getStoreNav(): Promise<StoreNav | null> {
  try {
    return await getCachedStoreNav()
  } catch (err) {
    console.error('getStoreNav error:', err)
    return null
  }
}

/** Call after a category or the navigation is saved. Never fails the save. */
export function refreshStoreNav() {
  try {
    revalidateTag(STORE_NAV_TAG)
    revalidatePath('/', 'layout')
  } catch (err) {
    console.error('refreshStoreNav error:', err)
  }
}
