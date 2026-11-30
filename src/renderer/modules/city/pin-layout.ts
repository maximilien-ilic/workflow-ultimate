type Pin = { x: number; y: number; width: number; height: number }
type Bounds = { left: number; top: number; width: number; height: number }
const gap = 4

function overlapsAt(top: number, height: number, box: Bounds) {
  return top < box.top + box.height + gap && top + height + gap > box.top
}

export function placeAgentPins(pins: readonly Pin[], width: number, height: number, buildings: readonly Bounds[] = []) {
  const placed = [...buildings]
  return pins.map((pin) => {
    const left = Math.max(0, Math.min(width - pin.width, pin.x - pin.width / 2))
    const top = Math.max(0, Math.min(height - pin.height, pin.y - pin.height))
    const blockers = placed.filter((box) => left < box.left + box.width + gap &&
      left + pin.width + gap > box.left).toSorted((a, b) => a.top - b.top)
    let above = top
    let below = top
    for (const box of blockers) {
      if (overlapsAt(below, pin.height, box)) below = box.top + box.height + gap
    }
    for (const box of blockers.toReversed()) {
      if (overlapsAt(above, pin.height, box)) above = box.top - pin.height - gap
    }
    const adjusted = above >= 0 ? above : below
    // shortcut: en cas de manque de place, la liste des agents reste accessible ; regrouper les étiquettes si les villes denses le nécessitent.
    if (adjusted + pin.height > height) return undefined
    const bounds = { left, top: adjusted, width: pin.width, height: pin.height }
    placed.push(bounds)
    return bounds
  })
}
