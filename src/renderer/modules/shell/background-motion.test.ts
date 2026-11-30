import { describe, expect, it, vi } from 'vitest'
import { animateWhileVisible, snowInSeason } from './background-motion'

describe('saison de neige', () => {
  it.each([
    [10, 24, false], [10, 25, true], [11, 31, true],
    [0, 1, true], [0, 6, true], [0, 7, false],
  ])('mois %d, jour %d', (month, day, expected) => {
    expect(snowInSeason(new Date(2026, month, day))).toBe(expected)
  })
})

describe('animation des fonds', () => {
  it('limite les images et suspend les dessins pendant que la fenêtre est masquée', () => {
    vi.useFakeTimers()
    const page = Object.assign(new EventTarget(), { hidden: false })
    vi.stubGlobal('document', page)
    const paint = vi.fn()
    const stop = animateWhileVisible(30, paint)
    try {
      vi.advanceTimersByTime(1000)
      expect(paint).toHaveBeenCalledTimes(29)
      page.hidden = true
      page.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(1000)
      expect(paint).toHaveBeenCalledTimes(29)
      page.hidden = false
      page.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(34)
      expect(paint).toHaveBeenCalledTimes(30)
    } finally {
      stop()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })
})
