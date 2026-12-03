import type { ReactNode } from 'react'

// What PersonDropdown lists beside the people, and how its search and its keys walk the list.

/** An option beside the people: a publisher group, a text to write. */
export interface DropdownExtra {
  value: string
  label: string
  /** One line of facts under the label. */
  facts?: string
  icon?: ReactNode
}

/** Options beside the people: some before them, each part under its label, some after, a search never hiding those. */
export interface DropdownExtras {
  before: DropdownExtra[]
  beforeLabel: string
  peopleLabel: string
  after: DropdownExtra[]
  searchPlaceholder: string
}

export function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
}

type ItemLike = { disabled: boolean }

export function findNextEnabled<T extends ItemLike>(items: T[], from: number, direction: 1 | -1): number {
  if (items.length === 0) return 0
  let index = from
  let remaining = items.length
  while (remaining > 0) {
    index = (index + direction + items.length) % items.length
    if (!items[index]?.disabled) return index
    remaining -= 1
  }
  return Math.max(0, from)
}
