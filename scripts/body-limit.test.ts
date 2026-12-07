import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAX_FILE_SIZE_BYTES } from '~/features/display-board/server/file-validation.server'
import { MAX_SPEAKER_LIST_BYTES } from '~/features/events/server/speaker-list-file.server'
import { bodyCapFor, createBodyLimit, DEFAULT_BODY_LIMIT } from '../body-limit.js'

const MB = 1024 * 1024

describe('bodyCapFor', () => {
  it('caps every body-carrying request at the default, anonymous POSTs included', () => {
    expect(bodyCapFor('POST', '/login')).toBe(DEFAULT_BODY_LIMIT)
    expect(bodyCapFor('POST', '/register')).toBe(DEFAULT_BODY_LIMIT)
    expect(bodyCapFor('POST', '/setup')).toBe(DEFAULT_BODY_LIMIT)
    expect(bodyCapFor('POST', '/password/forgot')).toBe(DEFAULT_BODY_LIMIT)
    expect(bodyCapFor('PUT', '/settings/general')).toBe(DEFAULT_BODY_LIMIT)
    expect(DEFAULT_BODY_LIMIT).toBe(1 * MB)
  })

  it('gives the board upload room for its PDF cap, and nothing else more', () => {
    expect(bodyCapFor('POST', '/board/documents/new')).toBeGreaterThan(MAX_FILE_SIZE_BYTES)
    expect(bodyCapFor('POST', '/board/documents/42/edit')).toBeGreaterThan(MAX_FILE_SIZE_BYTES)
    expect(bodyCapFor('POST', '/board/documents/new-dynamic')).toBe(DEFAULT_BODY_LIMIT)
  })

  it('gives the archive import the 500 MB file cap, and the external speakers list its own', () => {
    expect(bodyCapFor('POST', '/settings/data')).toBeGreaterThan(500 * MB)
    expect(bodyCapFor('POST', '/programs/external-speakers/congregations/7/update')).toBeGreaterThan(
      MAX_SPEAKER_LIST_BYTES,
    )
  })

  // The app's own forms post to `<path>.data` (React Router single fetch), `<path>/_.data` after a
  // trailing slash: an upload made from the page must get the same cap as the bare path.
  it('gives the same cap to the addresses the app’s forms post to', () => {
    const uploads = [
      '/settings/data',
      '/board/documents/new',
      '/board/documents/42/edit',
      '/programs/external-speakers/congregations/7/update',
      '/settings/map',
    ]
    for (const path of uploads) {
      expect(bodyCapFor('POST', `${path}.data`)).toBe(bodyCapFor('POST', path))
      expect(bodyCapFor('POST', `${path}/_.data`)).toBe(bodyCapFor('POST', path))
      expect(bodyCapFor('POST', `${path}.data?index`)).toBe(bodyCapFor('POST', path))
      expect(bodyCapFor('POST', path)).toBeGreaterThan(DEFAULT_BODY_LIMIT)
    }
    expect(bodyCapFor('POST', '/board/documents/new-dynamic.data')).toBe(DEFAULT_BODY_LIMIT)
    expect(bodyCapFor('POST', '/login.data')).toBe(DEFAULT_BODY_LIMIT)
  })

  it('reads the path alone: a query string or an odd address changes nothing and never throws', () => {
    expect(bodyCapFor('POST', '/settings/data?import=1')).toBe(bodyCapFor('POST', '/settings/data'))
    expect(bodyCapFor('POST', '//')).toBe(DEFAULT_BODY_LIMIT)
    expect(bodyCapFor('POST', '//evil.example/settings/data')).toBe(DEFAULT_BODY_LIMIT)
    expect(bodyCapFor('GET', '//')).toBeNull()
  })

  it('does not limit requests without a body', () => {
    expect(bodyCapFor('GET', '/login')).toBeNull()
    expect(bodyCapFor('HEAD', '/board/documents/new')).toBeNull()
  })
})

describe('bodyLimit', () => {
  let server: import('node:http').Server
  let base = ''
  const seen: Record<string, number> = {}
  const refused: { path: string; cap: number; declared?: number; received?: number }[] = []
  const bodyLimit = createBodyLimit({ onRefused: (req, sizes) => refused.push({ path: req.url ?? '', ...sizes }) })

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      bodyLimit(req, res, () => {
        // Same consumption as the React Router adapter: a data listener, then the end.
        const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
        let received = 0
        req.on('data', (chunk: Buffer) => {
          received += chunk.length
        })
        req.on('end', () => {
          seen[pathname] = received
          res.end(`received ${received}`)
        })
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    // Keep-alive sockets from fetch would hold close() open for their idle timeout.
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  })

  it('reads a body within its cap', async () => {
    const response = await fetch(`${base}/login`, { method: 'POST', body: Buffer.alloc(1000) })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('received 1000')
  })

  it('refuses a declared body over the cap before any of it is read', async () => {
    delete seen['/login']
    // The connection is closed while the client is still uploading, so the client may see the reset
    // rather than the 413: either way the handler never gets the body.
    const outcome = await fetch(`${base}/login`, { method: 'POST', body: Buffer.alloc(2 * MB) }).then(
      response => response.status,
      () => 'reset',
    )

    expect(outcome === 413 || outcome === 'reset').toBe(true)
    expect(seen['/login']).toBeUndefined()
  })

  it('cuts off a streamed body that grows past the cap, without a Content-Length', async () => {
    delete seen['/login']
    const outcome = await new Promise<'refused' | 'answered'>(resolve => {
      const request = http.request(`${base}/login`, { method: 'POST', headers: { 'Transfer-Encoding': 'chunked' } })
      request.on('response', () => resolve('answered'))
      request.on('error', () => resolve('refused'))
      request.on('close', () => resolve('refused'))
      // Stop writing as soon as the connection is gone, so the test never keeps uploading.
      const chunk = Buffer.alloc(256 * 1024)
      const pump = () => {
        for (let i = 0; i < 64; i++) {
          if (request.destroyed) return
          if (!request.write(chunk)) return request.once('drain', pump)
        }
        setImmediate(pump)
      }
      pump()
    })

    expect(outcome).toBe('refused')
    expect(seen['/login']).toBeUndefined()
  })

  it('answers 413 to a declared size over the cap without waiting for the body', async () => {
    delete seen['/login']
    refused.length = 0
    // Headers only: without the declared-size check the server would wait for a body that never comes.
    const status = await new Promise<number>((resolve, reject) => {
      const request = http.request(`${base}/login`, { method: 'POST', headers: { 'Content-Length': 2 * MB + 1 } })
      request.on('response', response => {
        response.resume()
        resolve(response.statusCode ?? 0)
        request.destroy()
      })
      request.on('error', reject)
      request.flushHeaders()
    })

    expect(status).toBe(413)
    expect(seen['/login']).toBeUndefined()
    expect(refused).toEqual([{ path: '/login', cap: DEFAULT_BODY_LIMIT, declared: 2 * MB + 1 }])
  })

  it('still reads an upload route up to its own cap', async () => {
    const response = await fetch(`${base}/board/documents/new`, { method: 'POST', body: Buffer.alloc(5 * MB) })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe(`received ${5 * MB}`)
  })

  it('reads an upload posted by the app’s own form up to the route’s cap', async () => {
    const response = await fetch(`${base}/board/documents/new.data`, { method: 'POST', body: Buffer.alloc(5 * MB) })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe(`received ${5 * MB}`)
  })
})
