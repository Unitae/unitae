// Production server: what `react-router-serve` does, with Express `trust proxy` on.
//
// TLS usually ends at a reverse proxy in front of the app (nginx, Caddy, an ingress), which
// forwards plain HTTP with `X-Forwarded-Proto: https`. React Router (since 8.3.1) refuses an
// action whose `Origin` does not match the request URL, scheme included, and the Express adapter
// builds that URL from `req.protocol`, which ignores `X-Forwarded-Proto` unless `trust proxy` is
// on. Without it every form submission behind HTTPS fails with a 400.
//
// `X-Forwarded-*` is honoured only when the TCP peer is on loopback or a private network, or as
// configured by UNITAE_TRUST_PROXY (Express `trust proxy` syntax). That is not an authentication
// boundary, and `Host` is always chosen by the client: never build absolute URLs from
// `request.url`, use UNITAE_BASE_URL.
import path from 'node:path'
import url from 'node:url'
import compression from 'compression'
import express from 'express'
import morgan from 'morgan'
import { createBodyLimit } from './body-limit.js'

// React and the app build read NODE_ENV once, when they load (development React, non-secure
// cookies), so default it before importing either. A static import would run before this line.
process.env.NODE_ENV ??= 'production'
const { createRequestHandler } = await import('@react-router/express')
const build = await import(url.pathToFileURL(path.resolve('build/server/index.js')).href)

const assetsDirectory = path.resolve(build.assetsBuildDirectory)
const port = Number(process.env.PORT) || 3000

const HOP_COUNT = /^\d+$/

// `true`, a hop count, or a comma-separated list of addresses, subnets and preset names.
function parseTrustProxy(value) {
  if (!value) return 'loopback, linklocal, uniquelocal'
  if (value === 'true' || value === 'false') return value === 'true'
  return HOP_COUNT.test(value) ? Number(value) : value
}

const app = express()
app.set('trust proxy', parseTrustProxy(process.env.UNITAE_TRUST_PROXY))
app.disable('x-powered-by')
// Map label glyphs are protobuf, which compression leaves alone by default: they shrink by a third.
app.use(compression({ filter: (req, res) => req.path.startsWith('/map-fonts/') || compression.filter(req, res) }))
app.use('/assets', express.static(path.join(assetsDirectory, 'assets'), { immutable: true, maxAge: '1y' }))
app.use(express.static(assetsDirectory))
app.use(express.static('public', { maxAge: '1h' }))
app.use('/.well-known', express.static(path.join(assetsDirectory, '.well-known')))
// `tiny`, minus what must not be kept in logs: the query string (search terms, names) and the secret
// segment of the paths that carry one — a calendar feed's token is long-lived and its URL is polled
// for as long as the subscription lives. Kubernetes probes, several a minute, are not logged.
const SECRET_PATH_SEGMENTS = [
  [/^\/feed\/[^/]+\/calendar\.ics$/, '/feed/:token/calendar.ics'],
  [/^\/verify-email\/[^/]+$/, '/verify-email/:token'],
  [/^\/password\/[^/]+\/reset(\.data)?$/, '/password/:userHash/reset'],
]
const PROBE_PATHS = new Set(['/health', '/livez'])
function loggablePath(req) {
  const pathname = req.originalUrl.split('?')[0]
  const secret = SECRET_PATH_SEGMENTS.find(([pattern]) => pattern.test(pathname))
  return secret ? secret[1] : pathname
}
morgan.token('path', loggablePath)
app.use(
  morgan(':method :path :status :res[content-length] - :response-time ms', { skip: req => PROBE_PATHS.has(req.path) }),
)

// The client address, as resolved by `trust proxy` above: X-Forwarded-For walked from the right,
// past trusted proxies. The leftmost entry is whatever the client sent, so the app must not key
// rate limits on it. Pass the resolved address on in a header of our own, overwriting any value
// the client sent under that name. Read by app/shared/utils/get-client-ip.ts.
const CLIENT_IP_HEADER = 'x-unitae-client-ip'
const IPV4_MAPPED_PREFIX = '::ffff:'
app.use((req, _res, next) => {
  delete req.headers[CLIENT_IP_HEADER]
  const ip = req.ip?.startsWith(IPV4_MAPPED_PREFIX) ? req.ip.slice(IPV4_MAPPED_PREFIX.length) : req.ip
  if (ip) req.headers[CLIENT_IP_HEADER] = ip
  next()
})
// Body caps before any route reads a body: the default for every route, larger ones for the uploads.
// A refusal is logged here: the app never sees the request, and the access log shows no status for a
// connection that was cut.
app.use(
  createBodyLimit({
    onRefused: (req, sizes) =>
      process.stdout.write(
        `${JSON.stringify({ level: 'warn', message: 'Request body over its cap', method: req.method, path: loggablePath(req), ...sizes, timestamp: new Date().toISOString() })}\n`,
      ),
  }),
)
app.all('/{*splat}', createRequestHandler({ build, mode: process.env.NODE_ENV }))

// Express 5 hands a bind failure (port taken, no permission) to this callback instead of throwing:
// rethrow it, or the process would report success while serving nothing.
const server = app.listen(port, error => {
  if (error) throw error
  process.stdout.write(`Server listening on http://localhost:${port}\n`)
})
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () =>
    server.close(error => {
      if (error) process.stderr.write(`${error.stack ?? error}\n`)
    }),
  )
}
