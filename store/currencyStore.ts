'use client'

import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { Currency } from '@/types'

interface CurrencyStore {
  /** The currency every price is shown in. Always SYP while the dollar is hidden. */
  currency: Currency
  /** What the customer picked last; only used while the dollar is shown. */
  preferred: Currency
  /** Set from the store setting by <CurrencyGate>. Hidden until it says otherwise. */
  usdAllowed: boolean
  toggle: () => void
  setCurrency: (c: Currency) => void
  setUsdAllowed: (allowed: boolean) => void
}

export const useCurrencyStore = create<CurrencyStore>()(
  persist(
    (set, get) => ({
      currency: 'SYP',
      preferred: 'SYP',
      usdAllowed: false,
      toggle: () => get().setCurrency(get().currency === 'SYP' ? 'USD' : 'SYP'),
      setCurrency: (c) => set({ preferred: c, currency: get().usdAllowed ? c : 'SYP' }),
      setUsdAllowed: (allowed) =>
        set({ usdAllowed: allowed, currency: allowed ? get().preferred : 'SYP' }),
    }),
    {
      name: 'kzora-currency',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      // Only the customer's choice is stored; the shown currency is always derived.
      partialize: (s) => ({ preferred: s.preferred }),
      migrate: (persisted: any) => ({ preferred: persisted?.currency === 'USD' ? 'USD' : 'SYP' }) as any,
      merge: (persisted: any, current) => {
        const preferred: Currency = persisted?.preferred === 'USD' ? 'USD' : 'SYP'
        return { ...current, preferred, currency: current.usdAllowed ? preferred : 'SYP' }
      },
    }
  )
)
