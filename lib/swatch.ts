import type { CSSProperties } from 'react'

/**
 * Background for a product-colour dot that keeps its real colour in night mode.
 *
 * The store has no dark theme, so phone browsers (Samsung Internet, Chrome's auto dark theme)
 * recolour the page themselves and turn black dots white and brown dots orange. Two guards:
 * - `color-scheme: only light` asks the browser to leave the dot alone (Chrome honours it).
 * - the colour is also painted as a 400px image. Browsers recolour plain colours and small
 *   icons but not photo-sized images, so this must stay large even though the dot is tiny.
 */
export function swatchStyle(hex: string): CSSProperties {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${hex}"/></svg>`
  return {
    colorScheme: 'only light',
    backgroundColor: hex,
    backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`,
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
  }
}
