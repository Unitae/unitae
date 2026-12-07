import { createHash } from 'node:crypto'

/**
 * A strong ETag for a value: the SHA-256 of its JSON with object keys sorted, so the same value always gives the same
 * tag whatever order it was built in. Quoted, as the header requires.
 */
export function strongEtag(value: unknown): string {
  return `"${createHash('sha256').update(canonicalJson(value)).digest('base64url')}"`
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (nested === null || typeof nested !== 'object' || Array.isArray(nested)) return nested
    const record = nested as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map(key => [key, record[key]]),
    )
  })
}

/** Whether an If-None-Match header names the tag. Weak comparison, as RFC 9110 has it for this header; `*` names any. */
export function ifNoneMatchHits(header: string | null, etag: string): boolean {
  if (header == null) return false
  if (header.trim() === '*') return true
  return header.split(',').some(candidate => candidate.trim().replace(WEAK_PREFIX, '') === etag)
}

const PRIVATE_REVALIDATE = 'private, no-cache'
const WEAK_PREFIX = /^W\//

/**
 * Answers a GET whose response depends only on what the tag names. A matching If-None-Match gets a 304 without calling
 * `render`; anything else is rendered, and a successful response carries the tag. Private: a shared cache keeps nothing,
 * and the browser asks again each time.
 */
export async function answerConditionally(
  request: Request,
  etag: string,
  render: () => Promise<Response>,
): Promise<Response> {
  if (ifNoneMatchHits(request.headers.get('If-None-Match'), etag)) {
    return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': PRIVATE_REVALIDATE } })
  }
  const response = await render()
  if (response.status !== 200) return response
  response.headers.set('ETag', etag)
  response.headers.set('Cache-Control', PRIVATE_REVALIDATE)
  return response
}
