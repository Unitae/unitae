interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

// A pin stands on its point: this far on each side of it, and above it.
const PIN = { side: 20, height: 36 }

/**
 * How far from the middle of the map a pin must go to be seen above the card that covers it, as an offset in pixels, or
 * null when the card leaves it in view. Everything is measured from the map's top left corner.
 */
export function offsetClearOfCard(
  pin: { x: number; y: number },
  map: { width: number; height: number },
  card: Box,
): [number, number] | null {
  const beside = pin.x + PIN.side < card.left || pin.x - PIN.side > card.right
  const covered = !beside && pin.y > card.top && pin.y - PIN.height < card.bottom
  if (!covered) return null
  return [0, card.top / 2 - map.height / 2]
}
