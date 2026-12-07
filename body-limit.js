// Request body caps for the production server. Every route that reads a body has a cap: the default
// for all of them, and a larger one only on the routes that take a file. The check runs before the
// body is read: a declared Content-Length over the cap is refused outright, and a body without one is
// counted as it streams in and cut off once it passes the cap. Anonymous POSTs (login, register,
// setup, password reset) therefore never buffer more than the default.
const MB = 1024 * 1024

export const DEFAULT_BODY_LIMIT = 1 * MB

// The first matching pattern wins. Sizes are the file cap of the route plus room for the other fields
// of its form.
const ROUTE_BODY_LIMITS = [
  // Archive import: the 500 MB file cap (settings data action).
  [/^\/settings\/data$/, 501 * MB],
  // Board PDF upload, new and replacement: the 20 MB file cap.
  [/^\/board\/documents\/(new|\d+\/edit)$/, 22 * MB],
  // External speakers list upload: the 10 MB file cap.
  [/^\/programs\/external-speakers\/congregations\/\d+\/update$/, 12 * MB],
]

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** The largest body the route accepts, in bytes; null when the method carries no body. */
export function bodyCapFor(method, pathname) {
  if (!BODY_METHODS.has(method)) return null
  const route = ROUTE_BODY_LIMITS.find(([pattern]) => pattern.test(pathname))
  return route ? route[1] : DEFAULT_BODY_LIMIT
}

function refuse(res) {
  res.writeHead(413, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('Payload Too Large')
}

/**
 * Express middleware. A body over its cap never reaches the handler: refused with 413 when the client
 * declared its size, and the connection dropped when it streamed past the cap. The counting listener
 * sees the same chunks as the handler's own listener, so it adds no buffering.
 */
export function bodyLimit(req, res, next) {
  const cap = bodyCapFor(req.method, new URL(req.url, 'http://localhost').pathname)
  if (cap == null) return next()

  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > cap) return refuse(res)

  let received = 0
  req.on('data', chunk => {
    received += chunk.length
    if (received > cap) {
      // Dropping the connection stops the body for the handler too, and frees the client's upload.
      req.socket.destroy()
    }
  })
  next()
}
