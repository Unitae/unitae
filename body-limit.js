// @ts-check
// Request body caps for the production server. Every route that reads a body has a cap: the default
// for all of them, and a larger one only on the routes that take a file. The check runs before the
// body is read: a declared Content-Length over the cap is refused outright, and a body without one is
// counted as it streams in and cut off once it passes the cap. Anonymous POSTs (login, register,
// setup, password reset) therefore never buffer more than the default.
const MB = 1024 * 1024

export const DEFAULT_BODY_LIMIT = 1 * MB

// The first matching pattern wins. Patterns match the route's path: a form submitted by the app
// itself (React Router's `<Form>`, `fetcher.submit`) posts to `<path>.data`, or `<path>/_.data` after
// a trailing slash, and that suffix is removed before matching. Sizes are the file cap of the route
// plus room for the other fields of its form; the file caps live in the app, named below.
/** @type {ReadonlyArray<readonly [RegExp, number]>} */
const ROUTE_BODY_LIMITS = [
  // Archive import: MAX_IMPORT_SIZE (settings data action), 500 MB.
  [/^\/settings\/data$/, 501 * MB],
  // Board PDF upload, new and replacement: MAX_FILE_SIZE_BYTES (board file validation), 20 MB.
  [/^\/board\/documents\/(new|\d+\/edit)$/, 22 * MB],
  // External speakers list upload: MAX_SPEAKER_LIST_BYTES, 10 MB.
  [/^\/programs\/external-speakers\/congregations\/\d+\/update$/, 12 * MB],
  // Card overlays: a GeoJSON file read in the browser and posted as URL-encoded text, which has no
  // cap of its own. Coordinates grow by about half once encoded.
  [/^\/settings\/map$/, 16 * MB],
]

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const SINGLE_FETCH_SUFFIX = /(\/_)?\.data$/

/**
 * The route's path, without the query string or the single-fetch suffix. Never throws.
 * @param {string} requestUrl
 */
function routePath(requestUrl) {
  return requestUrl.split('?')[0].replace(SINGLE_FETCH_SUFFIX, '')
}

/**
 * The largest body the route accepts, in bytes; null when the method carries no body.
 * @param {string | undefined} method
 * @param {string} requestUrl
 * @returns {number | null}
 */
export function bodyCapFor(method, requestUrl) {
  if (method == null) return null
  if (!BODY_METHODS.has(method)) return null
  const pathname = routePath(requestUrl)
  const route = ROUTE_BODY_LIMITS.find(([pattern]) => pattern.test(pathname))
  return route ? route[1] : DEFAULT_BODY_LIMIT
}

/** @param {import('node:http').ServerResponse} res */
function refuse(res) {
  res.writeHead(413, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('Payload Too Large')
}

/**
 * Express middleware. A body over its cap never reaches the handler: refused with 413 when the client
 * declared its size, and the connection dropped when it streamed past the cap. `onRefused` hears of
 * each refusal, for the log. The counting listener is attached before the handler's own, which the
 * adapter attaches in the same tick, so both see every chunk and nothing is buffered twice.
 * @typedef {{ cap: number, declared?: number, received?: number }} RefusedSizes
 * @param {{ onRefused?: (req: import('node:http').IncomingMessage, sizes: RefusedSizes) => void }} [options]
 */
export function createBodyLimit({ onRefused = () => {} } = {}) {
  /**
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {() => void} next
   */
  return function bodyLimit(req, res, next) {
    const cap = bodyCapFor(req.method, req.url ?? '/')
    if (cap == null) return next()

    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > cap) {
      onRefused(req, { cap, declared })
      return refuse(res)
    }

    let received = 0
    let cut = false
    req.on(
      'data',
      /** @param {Buffer} chunk */ chunk => {
        received += chunk.length
        if (received > cap && !cut) {
          cut = true
          onRefused(req, { cap, received })
          // Dropping the connection stops the body for the handler too, and stops the client's upload.
          req.socket.destroy()
        }
      },
    )
    next()
  }
}
