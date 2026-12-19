'use client'

import { useEffect } from 'react'
import { useCurrencyStore } from '@/store/currencyStore'

/** Applies the store owner's «إظهار الدولار» setting to the customer's currency. */
export default function CurrencyGate({ showUsd }: { showUsd: boolean }) {
  const setUsdAllowed = useCurrencyStore((s) => s.setUsdAllowed)
  useEffect(() => { setUsdAllowed(showUsd) }, [showUsd, setUsdAllowed])
  return null
}
