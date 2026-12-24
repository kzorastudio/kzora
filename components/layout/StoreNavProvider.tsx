'use client'

import { createContext, useContext } from 'react'
import type { StoreNav } from '@/lib/storeNavTypes'

const StoreNavContext = createContext<StoreNav | null>(null)

/** Menus read once by the root layout (lib/storeNav.ts). Null = load them in the browser. */
export const useStoreNav = () => useContext(StoreNavContext)

export default function StoreNavProvider({ value, children }: { value: StoreNav | null; children: React.ReactNode }) {
  return <StoreNavContext.Provider value={value}>{children}</StoreNavContext.Provider>
}
