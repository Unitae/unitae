import { valuesOf } from '~/shared/utils/form-changes'

// What the fields that come and go with the kind of person hold when nothing was entered.
const BLANK = new Set(['', 'none'])
const BAPTIZED_ONLY = new Set(['baptismDate', 'nomination', 'isAnointed'])

/**
 * How many fields of the publisher form hold something else than when it opened. Choosing « baptized » brings in its
 * date and appointment fields: they count once filled in, not for showing up empty. Leaving « baptized » takes them
 * away, which is the one change of kind.
 */
export function countPublisherFormChanges(before: FormData, after: FormData): number {
  const entered = (data: FormData, name: string) => valuesOf(data, name).filter(value => !BLANK.has(value))
  const names = new Set([...before.keys(), ...after.keys()])
  const baptized = after.get('kind') === 'baptized'
  return [...names].filter(name => {
    if (!baptized && BAPTIZED_ONLY.has(name)) return false
    const was = entered(before, name)
    const is = entered(after, name)
    return was.length !== is.length || was.some((value, index) => value !== is[index])
  }).length
}
