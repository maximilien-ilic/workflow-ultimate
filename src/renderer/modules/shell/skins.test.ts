import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const css = readFileSync(join(__dirname, 'skins.css'), 'utf8')
const clipMargin = Number(/overflow-clip-margin:\s*(\d+)px/.exec(css)?.[1])

// Sépare les ombres d’une liste sans couper les parenthèses de color-mix().
function splitShadows(value: string): string[] {
  const shadows: string[] = []
  let depth = 0
  let current = ''
  for (const char of value) {
    if (char === '(') depth++
    if (char === ')') depth--
    if (char === ',' && depth === 0) {
      shadows.push(current.trim())
      current = ''
    } else current += char
  }
  return [...shadows, current.trim()]
}

const outerShadows = [...css.matchAll(/box-shadow:([^;]+);/g)]
  .flatMap(([, value]) => splitShadows(value!))
  .filter((shadow) => !shadow.startsWith('inset'))

it('garde chaque ombre extérieure dans la marge peinte hors de la zone centrale', () => {
  expect(clipMargin).toBeGreaterThan(0)
  expect(outerShadows.length).toBeGreaterThan(0)
  for (const shadow of outerShadows) {
    const [x = 0, y = 0, blur = 0, spread = 0] = (shadow.match(/-?[\d.]+px|\b0\b/g) ?? []).map(Number.parseFloat)
    const reach = Math.max(Math.abs(x), Math.abs(y)) + blur + spread
    expect(reach, shadow).toBeLessThanOrEqual(clipMargin)
  }
})

it('dessine le second pixel du tube sans agrandir les tuiles ni décaler les terminaux', () => {
  const paneRule = /:root\[data-skin='tube'\] :is\(\.shell-tile, \.terminal-pane\)\s*\{([^}]*)\}/.exec(css)?.[1]
  const tileRule = /:root\[data-skin='tube'\] \.shell-tile\s*\{([^}]*)\}/.exec(css)?.[1]
  expect(paneRule).toBeDefined()
  expect(paneRule).toMatch(/border:\s*2px solid/)
  expect(tileRule).toBeDefined()
  expect(tileRule).toMatch(/border:\s*1px solid/)
  expect(tileRule).toMatch(/inset 0 0 0 1px/)
})
