/**
 * The canonical JSON of a value: object keys sorted, so equal values give equal text whatever order they were built in.
 *
 * Strict where JSON is lossy. A Map, a Set, a function, a symbol, a BigInt, a NaN or infinite number, an invalid date, a
 * class instance and a cycle all throw, with the path where they are; a key built from this text can then never agree
 * with a different value because a field was dropped or coerced. An `undefined` property is left out, as JSON leaves it
 * out: an optional field that is not there and one that is `undefined` read the same to the renderer.
 */
export function canonicalJson(value: unknown): string {
  return render(value, new Set<object>(), '$')
}

function render(value: unknown, ancestors: Set<object>, path: string): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value)
    case 'boolean':
      return value ? 'true' : 'false'
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError(`canonical JSON: non-finite number at ${path}`)
      return JSON.stringify(value)
    case 'object':
      break
    default:
      throw new TypeError(`canonical JSON: ${typeof value} at ${path}`)
  }
  if (value === null) return 'null'
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new TypeError(`canonical JSON: invalid date at ${path}`)
    return JSON.stringify(value.toISOString())
  }
  if (ancestors.has(value)) throw new TypeError(`canonical JSON: cycle at ${path}`)

  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      return `[${value.map((item, index) => renderItem(item, ancestors, `${path}[${index}]`)).join(',')}]`
    }
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      const name = (value as { constructor?: { name?: string } }).constructor?.name ?? 'object'
      throw new TypeError(`canonical JSON: ${name} at ${path}`)
    }
    const record = value as Record<string, unknown>
    const members = Object.keys(record)
      .sort()
      .filter(key => record[key] !== undefined)
      .map(key => `${JSON.stringify(key)}:${render(record[key], ancestors, `${path}.${key}`)}`)
    return `{${members.join(',')}}`
  } finally {
    ancestors.delete(value)
  }
}

function renderItem(item: unknown, ancestors: Set<object>, path: string): string {
  if (item === undefined) throw new TypeError(`canonical JSON: undefined at ${path}`)
  return render(item, ancestors, path)
}
