'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

export default function ScrollToTop() {
  const pathname = usePathname()

  useEffect(() => {
    // A link to a section (e.g. /faq#loyalty) should land on that section, not the top.
    const hash = window.location.hash.slice(1)
    if (hash) {
      const el = document.getElementById(decodeURIComponent(hash))
      if (el) {
        el.scrollIntoView({ behavior: 'instant', block: 'start' })
        return
      }
    }
    window.scrollTo({
        top: 0,
        left: 0,
        behavior: 'instant'
    })
  }, [pathname])

  return null
}
