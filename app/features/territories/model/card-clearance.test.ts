import { expect, it } from 'vitest'
import { offsetClearOfCard } from './card-clearance'

const TABLET = { width: 700, height: 600 }
const ACROSS = { left: 8, top: 360, right: 692, bottom: 572 }

it('brings a pin under the card to the middle of what is left above it', () => {
  const offset = offsetClearOfCard({ x: 200, y: 500 }, TABLET, ACROSS)

  expect(offset).toEqual([0, -120])
  expect(TABLET.height / 2 + (offset?.[1] ?? 0)).toBe(ACROSS.top / 2)
})

it('leaves the map where it is when the pin is in view, above the card or beside it', () => {
  expect(offsetClearOfCard({ x: 200, y: 300 }, TABLET, ACROSS)).toBeNull()
  expect(offsetClearOfCard({ x: 200, y: 500 }, TABLET, { ...ACROSS, left: 388 })).toBeNull()
})

it('counts the width of the pin, which the edge of the card may cut', () => {
  const card = { ...ACROSS, left: 388 }

  expect(offsetClearOfCard({ x: 385, y: 500 }, TABLET, card)).not.toBeNull()
  expect(offsetClearOfCard({ x: 360, y: 500 }, TABLET, card)).toBeNull()
})
