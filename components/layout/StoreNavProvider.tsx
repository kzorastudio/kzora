'use client'

import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import type { StoreNav } from '@/lib/storeNavTypes'

const StoreNavContext = createContext<StoreNav | null>(null)

/** How old the menus of an open tab may get before moving to another page checks them again. */
const RECHECK_AFTER_MS = 60_000

/** Menus read once by the root layout (lib/storeNav.ts). Null = load them in the browser. */
export const useStoreNav = () => useContext(StoreNavContext)

export default function StoreNavProvider({ value, children }: { value: StoreNav | null; children: React.ReactNode }) {
  const pathname = usePathname()
  const [newer, setNewer] = useState<StoreNav | null>(null)
  const checkedAt = useRef<number | null>(null)
  const current = newer ?? value
  const currentRef = useRef(current)
  currentRef.current = current

  // The root layout isn't rendered again while moving between pages, so a tab left
  // open would keep old menus after a category is saved. /api/store-nav answers from
  // the server's cache, so this doesn't reach the database.
  useEffect(() => {
    const now = Date.now()
    if (checkedAt.current === null) { checkedAt.current = now; return }
    if (pathname?.startsWith('/admin') || now - checkedAt.current < RECHECK_AFTER_MS) return
    checkedAt.current = now
    fetch('/api/store-nav')
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (d?.storeNav && JSON.stringify(d.storeNav) !== JSON.stringify(currentRef.current)) setNewer(d.storeNav)
      })
      .catch(() => {})
  }, [pathname])

  return <StoreNavContext.Provider value={current}>{children}</StoreNavContext.Provider>
}
