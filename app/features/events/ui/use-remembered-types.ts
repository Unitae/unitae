import { useEffect, useRef } from 'react'
import { useLocation, useNavigationType, useSearchParams } from 'react-router'

import { hiddenTypes, shownTypes } from '~/features/events/model/schedule-chip'

/** The address parameter of the « Types » filter: the types shown, every one when absent. */
export const TYPE_PARAM = 'type'

/**
 * Each person's « Types » filter on the events list, remembered in this browser (D66): the types hidden, so a type
 * created later shows. Every change made on the page — « Filtres », a chip, « Tout effacer » — replaces the address,
 * and only those are remembered. Arriving at an address that names no type (a link, the sidebar, the address bar,
 * back) takes the remembered filter; one that names types is shown as it is, never remembered. The memory is a
 * convenience: without storage the list shows every type.
 */
export function useRememberedTypes(kindIds: readonly number[], memoryKey: string) {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigationType = useNavigationType()
  const key = `unitae:events-list:hidden-types:${memoryKey}`
  const shown = params.getAll(TYPE_PARAM)
  const shownKey = shown.join(',')
  // What the address showed last: a change of page that leaves the types alone (the search, the view) is not saved.
  const previous = useRef(shownKey)

  // biome-ignore lint/correctness/useExhaustiveDependencies: once per address the page reaches
  useEffect(() => {
    const changed = shownKey !== previous.current
    previous.current = shownKey
    if (navigationType === 'REPLACE') {
      if (!changed) return
      try {
        localStorage.setItem(key, JSON.stringify(hiddenTypes(kindIds, shown, readMemory(key))))
      } catch {
        // No storage: nothing is remembered.
      }
      return
    }
    if (shown.length > 0) return
    const types = shownTypes(kindIds, readMemory(key))
    if (types == null) return
    setParams(
      prev => {
        prev.delete(TYPE_PARAM)
        for (const type of types) prev.append(TYPE_PARAM, type)
        return prev
      },
      { replace: true, preventScrollReset: true },
    )
  }, [location.key])
}

/** The remembered types, or null without storage or when what is stored does not read. */
function readMemory(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}
