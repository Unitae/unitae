import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router'

import { hiddenTypes, shownTypes } from '~/features/events/model/schedule-chip'

/** The address parameter of the « Types » filter: the types shown, every one when absent. */
export const TYPE_PARAM = 'type'

/**
 * Each person's « Types » filter on the events list, remembered in this browser (D66): the types hidden, so a type
 * created later shows. An address naming no type takes the remembered filter once; then every change is remembered.
 * The memory is a convenience: without storage the list shows every type.
 */
export function useRememberedTypes(kindIds: readonly number[], memoryKey: string) {
  const [params, setParams] = useSearchParams()
  const key = `unitae:events-list:hidden-types:${memoryKey}`
  const shown = params.getAll(TYPE_PARAM)
  const shownKey = shown.join(',')
  // What the address showed last: only a change is remembered, never the address the page arrived on.
  const previous = useRef(shownKey)

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on arriving at the page
  useEffect(() => {
    if (params.has(TYPE_PARAM)) return
    let remembered: unknown = null
    try {
      remembered = JSON.parse(localStorage.getItem(key) ?? 'null')
    } catch {
      return
    }
    const types = shownTypes(kindIds, remembered)
    if (types == null) return
    setParams(
      prev => {
        prev.delete(TYPE_PARAM)
        for (const type of types) prev.append(TYPE_PARAM, type)
        return prev
      },
      { replace: true, preventScrollReset: true },
    )
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: what the address shows is all it remembers
  useEffect(() => {
    if (shownKey === previous.current) return
    previous.current = shownKey
    try {
      localStorage.setItem(key, JSON.stringify(hiddenTypes(kindIds, shown)))
    } catch {
      // No storage: nothing is remembered.
    }
  }, [shownKey])
}
