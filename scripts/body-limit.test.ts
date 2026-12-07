import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bodyCapFor, bodyLimit, DEFAULT_BODY_LIMIT } from '../body-limit.js'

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

  it('gives the board upload room for a 20 MB PDF, and nothing else more', () => {
    expect(bodyCapFor('POST', '/board/documents/new')).toBeGreaterThanOrEqual(20 * MB)
    expect(bodyCapFor('POST', '/board/documents/42/edit')).toBeGreaterThanOrEqual(20 * MB)
    expect(bodyCapFor('POST', '/board/documents/new-dynamic')).toBe(DEFAULT_BODY_LIMIT)
  })

  it('gives the archive import the 500 MB file cap, and the external speakers list 10 MB', () => {
    expect(bodyCapFor('POST', '/settings/data')).toBeGreaterThanOrEqual(500 * MB)
    expect(bodyCapFor('POST', '/programs/external-speakers/congregations/7/update')).toBeGreaterThanOrEqual(10 * MB)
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

  it('still reads an upload route up to its own cap', async () => {
    const response = await fetch(`${base}/board/documents/new`, { method: 'POST', body: Buffer.alloc(5 * MB) })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe(`received ${5 * MB}`)
  })
})
