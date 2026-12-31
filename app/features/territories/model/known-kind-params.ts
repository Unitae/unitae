import type { KindKey } from './territory-kind.type'

/**
 * The address without a type the congregation no longer has, in `param`. An old link would otherwise go on narrowing a
 * page whose filters show nothing chosen. `none` stays: it is the choice of every type.
 */
export function withKnownKinds(params: URLSearchParams, known: readonly KindKey[], param: string): URLSearchParams {
  const values = params.getAll(param)
  const kept = values.filter(value => value === 'none' || known.includes(value))
  if (kept.length === values.length) return params
  const next = new URLSearchParams(params)
  next.delete(param)
  for (const value of kept) next.append(param, value)
  return next
}
