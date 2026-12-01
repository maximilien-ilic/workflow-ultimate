const november = 10
const december = 11
const january = 0

export function snowInSeason(date: Date) {
  const month = date.getMonth()
  const day = date.getDate()
  return (month === november && day >= 25) || month === december || (month === january && day <= 6)
}

const reducedMotion = '(prefers-reduced-motion: reduce)'

export const prefersReducedMotion = () => matchMedia(reducedMotion).matches

export function subscribeReducedMotion(update: () => void) {
  const media = matchMedia(reducedMotion)
  media.addEventListener('change', update)
  return () => media.removeEventListener('change', update)
}

export function animateWhileVisible(fps: number, paint: (elapsedSeconds: number) => void) {
  const interval = Math.ceil(1000 / fps)
  let timer: ReturnType<typeof setTimeout> | undefined
  let previous = 0
  function tick() {
    if (document.hidden) return
    const now = performance.now()
    paint(Math.min(0.1, (now - previous) / 1000))
    previous = now
    timer = setTimeout(tick, interval)
  }
  function sync() {
    clearTimeout(timer)
    previous = performance.now()
    if (!document.hidden) timer = setTimeout(tick, interval)
  }
  document.addEventListener('visibilitychange', sync)
  sync()
  return () => {
    document.removeEventListener('visibilitychange', sync)
    clearTimeout(timer)
  }
}
