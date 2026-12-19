// Is the dollar shown to customers? (homepage_settings.show_usd, owner-controlled
// from «الأسعار والعملة».) Following the Syrian-pound-only circular, the answer is
// NO unless the owner has explicitly turned it on — including before
// supabase/add_dollar_pricing.sql runs and when the lookup fails. The admin panel
// is unaffected: it always shows both currencies. Server only.

import { unstable_cache } from 'next/cache'
import { supabaseAdmin, supabaseAdminLive } from './supabase'

export const CURRENCY_SETTINGS_TAG = 'currency-settings'

const getCachedShowUsd = unstable_cache(
  async (): Promise<boolean> => {
    const { data, error } = await supabaseAdmin.from('homepage_settings').select('*').limit(1).maybeSingle()
    if (error) throw error
    return (data as { show_usd?: boolean } | null)?.show_usd === true
  },
  ['show-usd'],
  { revalidate: 3600, tags: [CURRENCY_SETTINGS_TAG] }
)

/** For pages: cached, busted by CURRENCY_SETTINGS_TAG when the owner saves. */
export async function isUsdShown(): Promise<boolean> {
  try {
    return await getCachedShowUsd()
  } catch (err) {
    console.error('isUsdShown error:', err)
    return false
  }
}

/** For writes (placing an order): read fresh, never from cache. */
export async function isUsdShownLive(): Promise<boolean> {
  try {
    const { data } = await supabaseAdminLive.from('homepage_settings').select('*').limit(1).maybeSingle()
    return (data as { show_usd?: boolean } | null)?.show_usd === true
  } catch {
    return false
  }
}

export function isMissingTable(error: { code?: string } | null | undefined): boolean {
  return !!error && (error.code === 'PGRST205' || error.code === '42P01')
}
