import { beforeEach, describe, expect, it, vi } from 'vitest'

const flush = vi.hoisted(() => ({ result: { eventsProcessed: 0, emailsEnqueued: 0, digestsRefused: 0 } }))

vi.mock('~/features/notifications/server/flush-settled.server', () => ({
  flushSettledNotifications: () => Promise.resolve(flush.result),
}))

const { loader } = await import('./cron.process-notifications')

const call = () =>
  loader({
    request: new Request('https://unitae.example.test/cron/process-notifications', {
      headers: { Authorization: 'Bearer cron-secret' },
    }),
  } as never)

beforeEach(() => {
  vi.stubEnv('UNITAE_CRON_SECRET', 'cron-secret')
})

describe('the notification flush route', () => {
  it('answers with what left', async () => {
    flush.result = { eventsProcessed: 3, emailsEnqueued: 2, digestsRefused: 0 }
    const response = await call()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, eventsProcessed: 3, emailsEnqueued: 2, digestsRefused: 0 })
  })

  it('fails when the queue refused a digest, so that the scheduled job shows it', async () => {
    flush.result = { eventsProcessed: 3, emailsEnqueued: 1, digestsRefused: 1 }
    const response = await call()
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ ok: false, digestsRefused: 1 })
  })
})
