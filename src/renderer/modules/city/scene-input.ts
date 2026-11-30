const dragThreshold = 4

export function bindCityInput(
  canvas: HTMLCanvasElement,
  orbit: (dx: number, dy: number) => void,
  zoom: (delta: number) => void,
  pick: (x: number, y: number) => void,
) {
  const listeners = new AbortController()
  const { signal } = listeners
  let drag: { pointer: number; x: number; y: number; moved: boolean } | undefined

  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || drag) return
      drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
      canvas.setPointerCapture(event.pointerId)
    },
    { signal },
  )

  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (drag?.pointer !== event.pointerId) return
      const dx = event.clientX - drag.x
      const dy = event.clientY - drag.y
      if (!drag.moved && Math.hypot(dx, dy) < dragThreshold) return
      drag = { pointer: drag.pointer, x: event.clientX, y: event.clientY, moved: true }
      orbit(dx, dy)
    },
    { signal },
  )

  canvas.addEventListener(
    'pointerup',
    (event) => {
      if (drag?.pointer !== event.pointerId) return
      if (!drag.moved) pick(event.clientX, event.clientY)
      drag = undefined
    },
    { signal },
  )

  canvas.addEventListener(
    'lostpointercapture',
    (event) => {
      if (drag?.pointer === event.pointerId) drag = undefined
    },
    { signal },
  )

  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      zoom(event.deltaY)
    },
    { passive: false, signal },
  )

  return () => listeners.abort()
}
