import { beforeEach, expect, it, vi } from 'vitest'
import type { HolderEntrance } from '~/features/territories/model/holder-territory'

// One page at a time: what React keeps of it from a render to the next, and the browser's storage.
const kept = vi.hoisted(() => ({
  open: undefined as unknown,
  ref: undefined as unknown,
  effects: [] as (() => void)[],
}))
vi.mock('react', () => ({
  useState: (initial: unknown) => {
    kept.open ??= initial
    const set = (next: unknown) => {
      kept.open = next
    }
    return [kept.open, set]
  },
  useRef: (initial: unknown) => {
    kept.ref ??= { current: initial }
    return kept.ref
  },
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => kept.effects.push(effect),
}))

const { useZoneNotes } = await import('./use-zone-notes')
type Page = Parameters<typeof useZoneNotes>[0]

const note = (notes: string) => [{ id: 1, notes }] as HolderEntrance[]
const PHONE: Page = { loanId: 5, entrances: note('Par la cour'), wide: false, listShown: true }

function render(page: Partial<Page> = {}) {
  kept.effects = []
  useZoneNotes({ ...PHONE, ...page })
  for (const effect of kept.effects) effect()
  return useZoneNotes({ ...PHONE, ...page })
}

function visit(page: Partial<Page> = {}) {
  kept.open = undefined
  kept.ref = undefined
  return render(page)
}

beforeEach(() => {
  const stored = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  })
})

it('opens the notes once the screen is known to be small', () => {
  expect(visit({ wide: undefined }).open).toBe(false)
  expect(render().open).toBe(true)
})

it('leaves closed what the holder closed: when the phone turns, and on the next visit', () => {
  visit().close()

  expect(render().open).toBe(false)
  expect(render({ wide: true, listShown: false }).open).toBe(false)
  expect(visit().open).toBe(false)
})

it('opens them again for another loan, and once a note has changed', () => {
  visit().close()

  expect(visit({ loanId: 6 }).open).toBe(true)
  expect(visit({ entrances: note('Par la rue') }).open).toBe(true)
})

it('opens nothing without notes, nor on a page that does not offer them', () => {
  expect(visit({ entrances: [] }).open).toBe(false)
  expect(visit({ loanId: undefined })).toMatchObject({ entrances: [], open: false })
})

it('works in a browser that refuses to store anything', () => {
  const refuse = () => {
    throw new Error('denied')
  }
  vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse })
  const notes = visit()
  expect(notes.open).toBe(true)

  notes.close()
  expect(render().open).toBe(false)
})
