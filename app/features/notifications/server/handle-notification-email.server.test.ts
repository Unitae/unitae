import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Pipeline-level tests: assert handleInstantEmail resolves recipients, looks up
// user records with `member` firstname, and calls sendEmail with a
// non-null react element and the expected to/from/subject.
//
// "Which template renders for which type" is covered by the per-feature manifest
// tests (features/{feature}/server/notifications.server.test.ts) and the
// registry-wide contract test — no need to re-assert component identity here.

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    userAccount: { findFirst: vi.fn() },
    notificationEvent: { updateMany: vi.fn() },
    notificationPreference: { findMany: vi.fn() },
    inboxNotification: { createMany: vi.fn(), findUnique: vi.fn() },
    pushDevice: { findMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  },
}))

vi.mock('~/shared/domain/congregation.server', () => ({
  resolveCongregation: vi.fn(),
}))

vi.mock('~/shared/infra/mailer.server', () => ({
  sendEmail: vi.fn(),
}))

vi.mock('~/shared/infra/logger.server', () => {
  const stub = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  return { createLogger: () => stub, logger: stub, default: stub }
})

vi.mock('~/shared/utils/worker-locale.server', () => ({
  // Spy that still passes through, so tests can assert whether the handler
  // even reached the worker context (used by the suspension-ordering test).
  runInWorkerContext: vi.fn((_locale: string, _timezone: string, fn: () => Promise<unknown>) => fn()),
}))

vi.mock('./resolve-recipients.server', async () => {
  const actual = await vi.importActual<typeof import('./resolve-recipients.server')>('./resolve-recipients.server')
  return {
    ...actual,
    resolveRoleRecipients: vi.fn(),
    // Keep the real namedRecipient so the mocked notificationPreference.findMany above drives the branch under test.
  }
})

const { handleDigestEmail, handleInstantEmail } = await import('./handle-notification-email.server')
const { unscopedDb } = await import('~/shared/infra/db.server')
const { resolveCongregation } = await import('~/shared/domain/congregation.server')
const { sendEmail } = await import('~/shared/infra/mailer.server')
const { resolveRoleRecipients } = await import('./resolve-recipients.server')
const { runInWorkerContext } = await import('~/shared/utils/worker-locale.server')
const { getLocale } = await import('~/i18n/paraglide/runtime')

const CONGREGATION = {
  id: 42,
  emailFrom: 'Assembly <noreply@test.org>',
  baseUrl: 'https://test.org',
  displayName: 'Test Assembly',
  locale: 'en',
  timezone: 'UTC',
  suspendedAt: null,
  demoExpiresAt: null,
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(resolveCongregation).mockResolvedValue(CONGREGATION as never)
  vi.mocked(unscopedDb.notificationPreference.findMany).mockResolvedValue([] as never)
  vi.mocked(unscopedDb.inboxNotification.createMany).mockResolvedValue({ count: 0 })
  // resetAllMocks clears the pass-through implementation; restore it so
  // handlers that reach the worker context actually execute their fn arg.
  vi.mocked(runInWorkerContext).mockImplementation(<T>(_locale: string, _timezone: string, fn: () => T | Promise<T>) =>
    fn(),
  )
})

describe('handleInstantEmail — recipientId branch (targets a specific user)', () => {
  it('looks up the user with member.firstname included and sends to their email', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'AccountName',
      member: null,
    } as never)

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'territory.sync.completed',
      recipientId: 7,
      recipientRole: null,
      payload: '{}',
    })

    // The query MUST include member so displayFirstname can resolve.
    expect(unscopedDb.userAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ member: { select: { firstname: true } } }),
      }),
    )
    // The WHERE must gate out left / anonymized members so publishers who
    // left the congregation don't receive instant notifications, and preserve
    // admin accounts (memberId: null) which are still valid targets.
    expect(unscopedDb.userAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          active: true,
          OR: [{ memberId: null }, { member: { leftAt: null, anonymizedAt: null } }],
        }),
      }),
    )
    expect(sendEmail).toHaveBeenCalledTimes(1)
    const sent = vi.mocked(sendEmail).mock.calls[0][0] as {
      to: string
      from: string
      subject: string
      react: ReactElement
    }
    expect(sent.to).toBe('user@test.org')
    expect(sent.from).toBe(CONGREGATION.emailFrom)
    expect(sent.subject).toBeTruthy()
    expect(sent.react).toBeTruthy()
  })

  it('prefers linked Member firstname when passing to the renderer', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'AccountName',
      member: { firstname: 'MemberName' },
    } as never)

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'territory.sync.completed',
      recipientId: 7,
      recipientRole: null,
      payload: '{}',
    })

    // The rendered react element should carry the Member firstname, not the
    // UserAccount one. Assert on the outgoing props at whatever depth the
    // template exposes them.
    const sent = vi.mocked(sendEmail).mock.calls[0][0] as { react: ReactElement }
    const jsonProps = JSON.stringify(sent.react.props)
    expect(jsonProps).toContain('MemberName')
    expect(jsonProps).not.toContain('AccountName')
  })

  it('skips the send when the recipient disabled the exact type in their preferences', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'Jean',
      member: null,
    } as never)
    vi.mocked(unscopedDb.notificationPreference.findMany).mockResolvedValue([
      { userId: 0, enabled: false, push: true },
    ] as never)

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'territory.sync.completed',
      recipientId: 7,
      recipientRole: null,
      payload: '{}',
    })

    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('still sends when the user has no preference row for this type (opt-out default)', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'Jean',
      member: null,
    } as never)
    vi.mocked(unscopedDb.notificationPreference.findMany).mockResolvedValue([] as never)

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'territory.sync.completed',
      recipientId: 7,
      recipientRole: null,
      payload: '{}',
    })

    expect(sendEmail).toHaveBeenCalledTimes(1)
  })
})

describe('handleInstantEmail — recipientRole branch (targets everyone with a permission)', () => {
  it('resolves recipients and sends one email per person', async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { userId: 1, email: 'a@test.org', firstname: 'Alice' },
      { userId: 2, email: 'b@test.org', firstname: null },
    ] as never)

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'board.document.deleted',
      recipientId: null,
      recipientRole: 'board-validator',
      payload: JSON.stringify({ title: 'Removed doc' }),
    })

    expect(sendEmail).toHaveBeenCalledTimes(2)
    const firstTo = (vi.mocked(sendEmail).mock.calls[0][0] as { to: string }).to
    const secondTo = (vi.mocked(sendEmail).mock.calls[1][0] as { to: string }).to
    expect([firstTo, secondTo]).toEqual(['a@test.org', 'b@test.org'])
  })

  it('sends nothing when the payload fails schema validation', async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { userId: 1, email: 'a@test.org', firstname: 'Alice' },
    ] as never)

    // board.document.expiring requires a non-empty documents array
    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'board.document.expiring',
      recipientId: null,
      recipientRole: 'board-validator',
      payload: JSON.stringify({ documents: [] }),
    })

    expect(sendEmail).not.toHaveBeenCalled()
    // Never behind the bell either: a row it could not word would count without showing.
    expect(unscopedDb.inboxNotification.createMany).not.toHaveBeenCalled()
  })
})

// Each email goes out in its recipient's language: the one they chose, else the congregation's
// (CONGREGATION.locale is 'en' here). Resend renders the body inside sendEmail, so the locale
// active there is the one the whole email is written in.
describe('handleInstantEmail — one language per recipient', () => {
  function recordLocalesSentIn() {
    const locales: string[] = []
    vi.mocked(sendEmail).mockImplementation(() => {
      locales.push(getLocale())
      return Promise.resolve(null)
    })
    return locales
  }

  it("writes each role recipient's email in that recipient's language", async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { userId: 1, email: 'a@test.org', firstname: 'Alice', locale: 'fr', mailOff: false, pushOff: false },
      { userId: 2, email: 'b@test.org', firstname: null, locale: null, mailOff: false, pushOff: false },
    ])
    const locales = recordLocalesSentIn()

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'board.document.deleted',
      recipientId: null,
      recipientRole: 'board-validator',
      payload: JSON.stringify({ title: 'Removed doc' }),
    })

    expect(locales).toEqual(['fr', 'en'])
  })

  it("writes a targeted recipient's email in the language they chose", async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'AccountName',
      locale: 'fr',
      member: null,
    } as never)
    const locales = recordLocalesSentIn()

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'territory.sync.completed',
      recipientId: 7,
      recipientRole: null,
      payload: '{}',
    })

    expect(unscopedDb.userAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ select: expect.objectContaining({ locale: true }) }),
    )
    expect(locales).toEqual(['fr'])
  })
})

describe('handleInstantEmail — transient mailer failures', () => {
  it('recipientId branch: propagates the throw so BullMQ retries (safe, single recipient)', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'Jean',
      member: null,
    } as never)
    vi.mocked(sendEmail).mockRejectedValue(new Error('Resend 429: rate limited'))

    // Single recipient: BullMQ retries, and the e-mail's key keeps a second copy from leaving.
    await expect(
      handleInstantEmail({
        type: 'notification-instant',
        congregationId: 42,
        notificationType: 'territory.sync.completed',
        recipientId: 7,
        recipientRole: null,
        payload: '{}',
      }),
    ).rejects.toThrow('Resend 429: rate limited')
  })

  it('recipientRole branch: one failure does not abort the fan-out or trigger a retry', async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { userId: 1, email: 'a@test.org', firstname: 'Alice' },
      { userId: 2, email: 'b@test.org', firstname: 'Bob' },
      { userId: 3, email: 'c@test.org', firstname: 'Carol' },
    ] as never)
    // Alice succeeds, Bob fails transiently, Carol succeeds.
    vi.mocked(sendEmail)
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error('Resend 500: upstream'))
      .mockResolvedValueOnce({} as never)

    // If Bob's throw propagated, Carol would wait for a retry. The fan-out MUST swallow per-recipient failures.
    await expect(
      handleInstantEmail({
        type: 'notification-instant',
        congregationId: 42,
        notificationType: 'board.document.deleted',
        recipientId: null,
        recipientRole: 'board-validator',
        payload: JSON.stringify({ title: 'Removed doc' }),
      }),
    ).resolves.toBeUndefined()

    // All three attempts happened, and each targeted its own recipient —
    // guards against a regression that re-closes-over `recipient` and mails
    // the same person N times.
    expect(sendEmail).toHaveBeenCalledTimes(3)
    expect(sendEmail).toHaveBeenNthCalledWith(1, expect.objectContaining({ to: 'a@test.org' }), expect.anything())
    expect(sendEmail).toHaveBeenNthCalledWith(2, expect.objectContaining({ to: 'b@test.org' }), expect.anything())
    expect(sendEmail).toHaveBeenNthCalledWith(3, expect.objectContaining({ to: 'c@test.org' }), expect.anything())
  })
})

describe('handleInstantEmail — missing recipient', () => {
  it('warns and skips when the recipient user is deactivated or not found', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue(null as never)

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'territory.sync.completed',
      recipientId: 9999,
      recipientRole: null,
      payload: '{}',
    })

    expect(sendEmail).not.toHaveBeenCalled()
    // No preference check either — we exit before that lookup.
    expect(unscopedDb.notificationPreference.findMany).not.toHaveBeenCalled()
  })
})

describe('handleDigestEmail — transient mailer failures partition per event', () => {
  it('marks the failing event failed, sends the others, and does not throw', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'Jean',
      member: null,
    } as never)
    // Event 1 succeeds, event 2 fails transiently, event 3 succeeds.
    vi.mocked(sendEmail)
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error('Resend 500: upstream'))
      .mockResolvedValueOnce({} as never)

    await expect(
      handleDigestEmail({
        type: 'notification-digest',
        congregationId: 42,
        recipientId: 7,
        events: [
          {
            type: 'programme.assignment.assigned',
            entityType: 'EventPart',
            entityId: 501,
            payload: JSON.stringify({
              eventId: 1,
              eventName: 'meeting',
              eventDate: '2026-07-20',
              assignmentName: 'A',
              role: 'speaker',
              link: '/board',
            }),
          },
          {
            type: 'programme.assignment.assigned',
            entityType: 'EventPart',
            entityId: 502,
            payload: JSON.stringify({
              eventId: 1,
              eventName: 'meeting',
              eventDate: '2026-07-20',
              assignmentName: 'B',
              role: 'speaker',
              link: '/board',
            }),
          },
          {
            type: 'programme.assignment.assigned',
            entityType: 'EventPart',
            entityId: 503,
            payload: JSON.stringify({
              eventId: 1,
              eventName: 'meeting',
              eventDate: '2026-07-20',
              assignmentName: 'C',
              role: 'speaker',
              link: '/board',
            }),
          },
        ],
        notificationEventIds: [11, 22, 33],
      }),
    ).resolves.toBeUndefined()

    // All three send attempts happened — event 2's failure did not abort.
    expect(sendEmail).toHaveBeenCalledTimes(3)
    // Only event 22 is flipped to failed; events 11 and 33 stay `sent` from
    // flush-settled.
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledTimes(1)
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [22] } },
        data: expect.objectContaining({ status: 'failed' }),
      }),
    )
  })
})

// A job that waited in the queue (a stopped worker) past the start of the day its reminder speaks of: too late.
describe('handleDigestEmail — a notice past its expiry', () => {
  const reminder = (startsAt: string) => ({
    type: 'programme.assignment.reminder',
    entityType: 'AssignmentReminder',
    entityId: 1,
    payload: JSON.stringify({
      timeZone: 'UTC',
      assignments: [
        { eventId: 1, eventName: 'meeting', startsAt, allDay: false, assignmentName: 'A', role: 'speaker' },
      ],
      link: '/board',
    }),
  })
  const assigned = {
    type: 'programme.assignment.assigned',
    entityType: 'EventPart',
    entityId: 502,
    payload: JSON.stringify({
      eventId: 1,
      eventName: 'meeting',
      eventDate: '2026-07-20',
      assignmentName: 'B',
      role: 'speaker',
      link: '/board',
    }),
  }
  const digest = (events: unknown[]) =>
    ({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 7,
      events,
      notificationEventIds: [11, 22],
    }) as never

  beforeEach(() => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'Jean',
      member: null,
    } as never)
    vi.mocked(sendEmail).mockResolvedValue({} as never)
  })

  it('drops it before sending the rest, marks it cancelled, and keeps the rest under their own ids', async () => {
    const order: string[] = []
    vi.mocked(unscopedDb.notificationEvent.updateMany).mockImplementation((() => {
      order.push('cancel')
      return Promise.resolve({ count: 1 })
    }) as never)
    vi.mocked(sendEmail).mockImplementation((() => {
      order.push('send')
      return Promise.resolve({})
    }) as never)

    await handleDigestEmail(digest([reminder('2026-07-20T18:00:00.000Z'), assigned]))

    expect(order).toEqual(['cancel', 'send'])
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [11] } }, data: expect.objectContaining({ status: 'cancelled' }) }),
    )
    // The notice left is the assignment, behind the bell under its own id.
    const bell = JSON.stringify(vi.mocked(unscopedDb.inboxNotification.createMany).mock.calls)
    expect(bell).toContain('event:22')
    expect(bell).not.toContain('event:11')
  })

  it('sends a reminder whose day has not begun', async () => {
    await handleDigestEmail(digest([reminder('2999-01-01T18:00:00.000Z'), assigned]))

    expect(sendEmail).toHaveBeenCalledTimes(2)
    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
  })
})

// A visitor's demo copy holds whatever addresses they typed: it never mails
// anyone, whatever triggered the notification.
describe('demo copies mail nobody, and keep their notices behind the bell', () => {
  const COPY = { ...CONGREGATION, demoExpiresAt: new Date('2026-11-20T11:00:00Z') }

  it('handleInstantEmail: does not send', async () => {
    vi.mocked(resolveCongregation).mockResolvedValue(COPY as never)
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { userId: 9, email: 'visitor@demo.test', firstname: null, locale: null, mailOff: false, pushOff: false },
    ])

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'board.document.deleted',
      recipientId: null,
      recipientRole: 'board-validator',
      payload: JSON.stringify({ title: 'Removed doc' }),
    })

    expect(sendEmail).not.toHaveBeenCalled()
    expect(vi.mocked(unscopedDb.inboxNotification.createMany).mock.calls[0]?.[0]).toMatchObject({
      data: [{ userId: 9, type: 'board.document.deleted', payloads: [{ title: 'Removed doc' }] }],
    })
  })

  it('handleDigestEmail: does not send', async () => {
    vi.mocked(resolveCongregation).mockResolvedValue(COPY as never)
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { userId: 9, email: 'visitor@demo.test', firstname: null, locale: null, mailOff: false, pushOff: false },
    ])

    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 0,
      events: [
        {
          type: 'board.document.created',
          entityType: 'BoardDocument',
          entityId: 100,
          payload: JSON.stringify({ title: 'Doc A', documentId: 100 }),
        },
      ],
      notificationEventIds: [11],
    })

    expect(sendEmail).not.toHaveBeenCalled()
    expect(vi.mocked(unscopedDb.inboxNotification.createMany).mock.calls[0]?.[0]).toMatchObject({
      data: [{ userId: 9, source: 'event:11' }],
    })
    // Delivered, not died in the loop's catch: nothing marked failed.
    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
  })
})

describe('suspended congregations are gated out of the pipeline', () => {
  const SUSPENDED = { ...CONGREGATION, suspendedAt: new Date('2026-07-01T00:00:00Z') }

  it('handleInstantEmail: recipientId branch — does not query the DB or send', async () => {
    vi.mocked(resolveCongregation).mockResolvedValue(SUSPENDED as never)

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'territory.sync.completed',
      recipientId: 7,
      recipientRole: null,
      payload: '{}',
    })

    expect(unscopedDb.userAccount.findFirst).not.toHaveBeenCalled()
    expect(sendEmail).not.toHaveBeenCalled()
    // The guard runs BEFORE runInWorkerContext — moving it inside would waste
    // an AsyncLocalStorage frame and this assertion would catch the drift.
    expect(runInWorkerContext).not.toHaveBeenCalled()
  })

  it('handleInstantEmail: recipientRole branch — does not resolve recipients or send', async () => {
    vi.mocked(resolveCongregation).mockResolvedValue(SUSPENDED as never)

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'board.document.deleted',
      recipientId: null,
      recipientRole: 'board-validator',
      payload: JSON.stringify({ title: 'Removed doc' }),
    })

    expect(resolveRoleRecipients).not.toHaveBeenCalled()
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('handleDigestEmail: does not send and does not mark events failed', async () => {
    vi.mocked(resolveCongregation).mockResolvedValue(SUSPENDED as never)

    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 0,
      events: [
        {
          type: 'board.document.created',
          entityType: 'BoardDocument',
          entityId: 100,
          payload: JSON.stringify({ title: 'Doc A', documentId: 100 }),
        },
      ],
      notificationEventIds: [11],
    })

    expect(sendEmail).not.toHaveBeenCalled()
    // Suspension is not a render failure — leave rows in whatever status
    // flush-settled left them; do not flip anything to `failed`.
    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
    // Same guard-before-context invariant as the instant path.
    expect(runInWorkerContext).not.toHaveBeenCalled()
  })
})

describe('handleDigestEmail — success / failure partitioning', () => {
  it('marks nothing failed when every event renders (flush already marked them sent)', async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { userId: 1, email: 'a@test.org', firstname: 'Alice' },
    ] as never)

    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 0,
      events: [
        {
          type: 'board.document.created',
          entityType: 'BoardDocument',
          entityId: 100,
          payload: JSON.stringify({ title: 'Doc A', documentId: 100 }),
        },
        {
          type: 'board.document.created',
          entityType: 'BoardDocument',
          entityId: 200,
          payload: JSON.stringify({ title: 'Doc B', documentId: 200 }),
        },
      ],
      notificationEventIds: [11, 22],
    })

    // Both events rendered → no updateMany call. flush-settled already
    // marked them `sent` before the job ran; only failures need a flip.
    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
    expect(sendEmail).toHaveBeenCalledTimes(2)
  })

  it('marks only the specific event IDs whose render failed as failed', async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { userId: 1, email: 'a@test.org', firstname: 'Alice' },
    ] as never)

    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 0,
      events: [
        {
          type: 'board.document.created',
          entityType: 'BoardDocument',
          entityId: 100,
          payload: JSON.stringify({ title: 'Doc A', documentId: 100 }),
        },
        {
          type: 'board.document.created',
          entityType: 'BoardDocument',
          entityId: 200,
          payload: JSON.stringify({ /* missing documentId — schema fails */ title: 'Doc B' }),
        },
        {
          type: 'unregistered.type',
          entityType: 'Nothing',
          entityId: 300,
          payload: '{}',
        },
      ],
      notificationEventIds: [11, 22, 33],
    })

    // Events 22 (bad payload) and 33 (unregistered) should be recorded as failed;
    // event 11 stays `sent` (from flush-settled).
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledTimes(1)
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [22, 33] } },
        data: expect.objectContaining({ status: 'failed' }),
      }),
    )
    // Only the valid event's mail was sent.
    expect(sendEmail).toHaveBeenCalledTimes(1)
  })

  it('does not touch the DB when events is empty', async () => {
    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 0,
      events: [],
      notificationEventIds: [],
    })

    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('respects the recipient preference on the entity-user (recipientId!=0) branch', async () => {
    // Simulate the entity-user path: recipientId points at a specific user;
    // that user disabled the type in their preferences.
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'Jean',
      member: null,
    } as never)
    vi.mocked(unscopedDb.notificationPreference.findMany).mockResolvedValue([
      { userId: 0, enabled: false, push: true },
    ] as never)

    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 7,
      events: [
        {
          type: 'programme.assignment.assigned',
          entityType: 'EventPart',
          entityId: 500,
          payload: JSON.stringify({
            eventId: 1,
            eventName: 'meeting',
            eventDate: '2026-07-20',
            assignmentName: 'Part',
            role: 'speaker',
            link: '/board',
          }),
        },
      ],
      notificationEventIds: [77],
    })

    // Preference-blocked events do NOT count as permanent failures — the row
    // stays `sent` (its lifecycle already terminated at flush time). The user
    // simply didn't get an email.
    expect(sendEmail).not.toHaveBeenCalled()
    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
  })

  it('gates recipient lookup on notificationRecipientFilter (left/anonymized members excluded, admins preserved)', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'Jean',
      member: null,
    } as never)

    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 7,
      events: [
        {
          type: 'programme.assignment.assigned',
          entityType: 'EventPart',
          entityId: 500,
          payload: JSON.stringify({
            eventId: 1,
            eventName: 'meeting',
            eventDate: '2026-07-20',
            assignmentName: 'Part',
            role: 'speaker',
            link: '/board',
          }),
        },
      ],
      notificationEventIds: [77],
    })

    expect(unscopedDb.userAccount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          active: true,
          OR: [{ memberId: null }, { member: { leftAt: null, anonymizedAt: null } }],
        }),
      }),
    )
  })
})

describe('handleDigestEmail — recipientId=0 role-fanout branch', () => {
  it('flips the event to failed when one role recipient mailer-fails, other recipients still receive it', async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { userId: 1, email: 'a@test.org', firstname: 'Alice' },
      { userId: 2, email: 'b@test.org', firstname: 'Bob' },
      { userId: 3, email: 'c@test.org', firstname: 'Carol' },
    ] as never)
    // Alice succeeds, Bob fails, Carol succeeds — inside sendEventEmail's
    // role loop. The per-recipient catch keeps the fan-out going and the
    // event ends up marked failed.
    vi.mocked(sendEmail)
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error('Resend 500: upstream'))
      .mockResolvedValueOnce({} as never)

    await expect(
      handleDigestEmail({
        type: 'notification-digest',
        congregationId: 42,
        recipientId: 0,
        events: [
          {
            type: 'board.document.created',
            entityType: 'BoardDocument',
            entityId: 900,
            payload: JSON.stringify({ title: 'Doc X', documentId: 900 }),
          },
        ],
        notificationEventIds: [55],
      }),
    ).resolves.toBeUndefined()

    expect(sendEmail).toHaveBeenCalledTimes(3)
    // One transient failure among the three recipients is enough to flip
    // the event; the other two already received their email.
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [55] } },
        data: expect.objectContaining({ status: 'failed' }),
      }),
    )
  })

  it('marks the event failed when its type has no registered recipientRole config', async () => {
    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 0,
      events: [
        {
          type: 'unregistered.type.xyz',
          entityType: 'Nothing',
          entityId: 999,
          payload: '{}',
        },
      ],
      notificationEventIds: [66],
    })

    // Drift between producer and NOTIFICATION_TYPES registry — treat as
    // permanent so it surfaces in ops rather than silently disappearing.
    expect(resolveRoleRecipients).not.toHaveBeenCalled()
    expect(sendEmail).not.toHaveBeenCalled()
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [66] } },
        data: expect.objectContaining({ status: 'failed' }),
      }),
    )
  })
})

describe('handleDigestEmail — recipient lookup misses', () => {
  it('does not flip the event to failed when the recipient is no longer active', async () => {
    // Recipient was deactivated between flush-settled and this job firing.
    // Not a delivery failure — nothing to deliver — but the event row must
    // NOT be flipped to `failed` (that would suggest something went wrong).
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue(null as never)

    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 7,
      events: [
        {
          type: 'programme.assignment.assigned',
          entityType: 'EventPart',
          entityId: 700,
          payload: JSON.stringify({
            eventId: 1,
            eventName: 'meeting',
            eventDate: '2026-07-20',
            assignmentName: 'A',
            role: 'speaker',
            link: '/board',
          }),
        },
      ],
      notificationEventIds: [88],
    })

    expect(sendEmail).not.toHaveBeenCalled()
    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
  })
})

describe('handleDigestEmail — notificationEventIds bookkeeping', () => {
  it('drops the failure quietly when events.length exceeds notificationEventIds.length', async () => {
    // Defensive: if a producer ever ships mismatched arrays, index-based
    // lookup returns undefined for the overflow event and the typeof-number
    // guard drops it. Assert this actually happens — a regression that
    // e.g. crashes on undefined would ship without this test.
    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 0,
      events: [
        {
          // Unregistered type → permanent-failure result → tries to look up
          // its id in notificationEventIds.
          type: 'unregistered.type.xyz',
          entityType: 'Nothing',
          entityId: 111,
          payload: '{}',
        },
      ],
      // Empty array — index 0 is undefined.
      notificationEventIds: [],
    })

    // No failure ids to update.
    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
  })
})

describe('handleDigestEmail — several notices in one e-mail', () => {
  const payload = (overrides: Record<string, unknown> = {}) =>
    JSON.stringify({
      eventId: 1,
      eventName: 'Field service',
      eventDate: 'Wednesday, 16 December',
      assignmentName: 'Conductor',
      role: 'servant',
      batch: 'recurrence:7',
      link: '/board/dynamic/3/viewer?eventId=1',
      ...overrides,
    })
  const event = (type: string, overrides: Record<string, unknown> = {}) => ({
    type: `programme.assignment.${type}`,
    entityType: 'Item',
    entityId: 1,
    payload: payload(overrides),
  })
  const digest = (events: ReturnType<typeof event>[], recipientId = 7) =>
    handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId,
      events,
      notificationEventIds: events.map((_event, index) => 100 + index),
    })
  const sent = () =>
    vi.mocked(sendEmail).mock.calls.map(([mail]) => ({
      subject: mail.subject,
      props: (mail.react as ReactElement<{ assignments?: { date: string }[]; eventDate?: string; link: string }>).props,
    }))

  beforeEach(() => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'A',
      locale: null,
      member: null,
    } as never)
  })

  it('puts a batch behind the bell as one notice, keyed by all its events', async () => {
    await digest([event('assigned'), event('assigned', { eventId: 2, eventDate: 'Sunday, 20 December' })])

    const calls = vi.mocked(unscopedDb.inboxNotification.createMany).mock.calls
    expect(calls).toHaveLength(1)
    const args = calls[0]?.[0] as unknown as { data: { payloads: unknown[]; source: string }[] } | undefined
    const [row] = args?.data ?? []
    expect(row?.payloads).toHaveLength(2)
    expect(row?.source).toBe('event:100,101')
  })

  it('tells a batch’s assignments in one, the document they are all in its link', async () => {
    await digest([
      event('assigned'),
      event('assigned', { eventDate: 'Wednesday, 23 December', link: '/board/dynamic/3/viewer?eventId=2' }),
    ])
    expect(sent()).toHaveLength(1)
    expect(sent()[0]?.props.assignments?.map(each => each.date)).toEqual([
      'Wednesday, 16 December',
      'Wednesday, 23 December',
    ])
    expect(sent()[0]?.props.link).toBe('/board/dynamic/3/viewer')
  })

  it('leads to the board when they are in several documents', async () => {
    await digest([event('assigned'), event('assigned', { link: '/board' })])
    expect(sent()[0]?.props.link).toBe('/board')
  })

  it('names each event when they are of several', async () => {
    await digest([event('assigned'), event('assigned', { eventName: 'Other', eventDate: 'Friday, 18 December' })])
    expect(sent()).toHaveLength(1)
    expect(sent()[0]?.props.assignments?.map(each => each.date)).toEqual([
      'Wednesday, 16 December · Field service',
      'Friday, 18 December · Other',
    ])
  })

  it('tells apart those given and those taken away, another batch and what has no batch', async () => {
    await digest([
      event('assigned'),
      event('unassigned'),
      event('assigned', { batch: 'recurrence:8' }),
      event('assigned', { batch: undefined }),
      event('assigned', { batch: undefined }),
    ])
    expect(sent()).toHaveLength(5)
  })

  it('tells one alone under its batch as any single assignment', async () => {
    await digest([event('assigned')])
    expect(sent()[0]?.props.assignments).toBeUndefined()
    expect(sent()[0]?.props.eventDate).toBe('Wednesday, 16 December')
  })

  it('marks every notice of a batch failed when its e-mail does not leave, and only those', async () => {
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error('mailer down'))
    await digest([event('assigned'), event('unassigned'), event('assigned')])
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledTimes(1)
    const call = vi.mocked(unscopedDb.notificationEvent.updateMany).mock.calls[0][0]
    expect(call?.where).toEqual({ id: { in: [100, 102] } })
  })

  it('sends a damaged one alone, where it fails by itself', async () => {
    await digest([event('assigned'), { ...event('assigned'), payload: '{' }, event('assigned')])
    expect(sent()).toHaveLength(1)
    const call = vi.mocked(unscopedDb.notificationEvent.updateMany).mock.calls[0][0]
    expect(call?.where).toEqual({ id: { in: [101] } })
  })
})

describe('the bell gets every notice, whatever the reader chose for e-mail', () => {
  const USER = { id: 7, email: 'user@test.org', firstname: 'Ana', locale: null, member: null }
  const INSTANT = {
    type: 'notification-instant' as const,
    congregationId: 42,
    notificationType: 'territory.sync.completed',
    recipientId: 7,
    recipientRole: null,
    payload: JSON.stringify({ created: 1, missing: 2 }),
  }

  it('puts behind the bell a notice whose e-mail its reader turned off, and mails nothing', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue(USER as never)
    vi.mocked(unscopedDb.notificationPreference.findMany).mockResolvedValue([
      { userId: 0, enabled: false, push: true },
    ] as never)

    await handleInstantEmail(INSTANT, '88')

    expect(sendEmail).not.toHaveBeenCalled()
    expect(vi.mocked(unscopedDb.inboxNotification.createMany).mock.calls[0]?.[0]).toEqual({
      data: [
        {
          congregationId: 42,
          userId: 7,
          type: 'territory.sync.completed',
          payloads: [{ created: 1, missing: 2 }],
          source: 'job:88',
        },
      ],
      skipDuplicates: true,
    })
  })

  it('writes the bell once for a job retried after a failed e-mail', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue(USER as never)
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error('Resend down'))

    await expect(handleInstantEmail(INSTANT, '88')).rejects.toThrow('Resend down')
    await handleInstantEmail(INSTANT, '88')

    const sources = vi
      .mocked(unscopedDb.inboxNotification.createMany)
      .mock.calls.map(([args]) => (args as { data: { source: string }[] }).data[0]?.source)
    // The same source both times: the unique key keeps one row.
    expect(sources).toEqual(['job:88', 'job:88'])
    // And the same key for the e-mail: Resend sends it once.
    const keys = vi.mocked(sendEmail).mock.calls.map(([, options]) => options?.idempotencyKey)
    expect(keys).toEqual([expect.stringContaining('notice/'), keys[0]])
  })

  it('still mails when the bell cannot be written', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue(USER as never)
    vi.mocked(unscopedDb.inboxNotification.createMany).mockRejectedValue(new Error('db blip'))

    await handleInstantEmail(INSTANT, '89')

    expect(sendEmail).toHaveBeenCalledOnce()
  })

  it('keys a digest’s notice by its events, so a retried digest writes it once', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue(USER as never)

    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 7,
      events: [{ type: 'territory.sync.completed', entityType: 'X', entityId: 1, payload: '{}' }],
      notificationEventIds: [501],
    })

    expect(vi.mocked(unscopedDb.inboxNotification.createMany).mock.calls[0]?.[0]).toMatchObject({
      data: [{ source: 'event:501' }],
    })
  })
})

describe('who turned the e-mail off, by every path', () => {
  const ON = { userId: 1, email: 'on@test.org', firstname: null, locale: null, mailOff: false, pushOff: false }
  const OFF = { userId: 2, email: 'off@test.org', firstname: null, locale: null, mailOff: true, pushOff: false }
  const rows = () =>
    vi
      .mocked(unscopedDb.inboxNotification.createMany)
      .mock.calls.map(([args]) => (args as { data: { userId: number }[] }).data[0]?.userId)

  it('instant, to a role: mails only who kept it, and puts it behind both bells', async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([ON, OFF])

    await handleInstantEmail({
      type: 'notification-instant',
      congregationId: 42,
      notificationType: 'board.document.deleted',
      recipientId: null,
      recipientRole: 'board-validator',
      payload: JSON.stringify({ title: 'Doc' }),
      deliveryId: 'd-1',
    })

    expect(vi.mocked(sendEmail).mock.calls.map(([mail]) => mail.to)).toEqual(['on@test.org'])
    expect(rows()).toEqual([1, 2])
  })

  it('digest, to a role: the same', async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([ON, OFF])

    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 0,
      events: [
        {
          type: 'board.document.created',
          entityType: 'BoardDocument',
          entityId: 1,
          payload: '{"title":"A","documentId":1}',
        },
      ],
      notificationEventIds: [5],
    })

    expect(vi.mocked(sendEmail).mock.calls.map(([mail]) => mail.to)).toEqual(['on@test.org'])
    expect(rows()).toEqual([1, 2])
  })

  it('digest, to a named recipient: no e-mail, the bell still', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 2,
      email: 'off@test.org',
      firstname: null,
      locale: null,
      member: null,
    } as never)
    vi.mocked(unscopedDb.notificationPreference.findMany).mockResolvedValue([
      { userId: 0, enabled: false, push: true },
    ] as never)

    await handleDigestEmail({
      type: 'notification-digest',
      congregationId: 42,
      recipientId: 2,
      events: [{ type: 'territory.sync.completed', entityType: 'X', entityId: 1, payload: '{}' }],
      notificationEventIds: [6],
    })

    expect(sendEmail).not.toHaveBeenCalled()
    expect(rows()).toEqual([2])
  })

  // The bell is then the only channel: a lost write must not pass for a delivery.
  it('lets a failed bell write fail the delivery when no e-mail goes, for the job to retry', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 2,
      email: 'off@test.org',
      firstname: null,
      locale: null,
      member: null,
    } as never)
    vi.mocked(unscopedDb.notificationPreference.findMany).mockResolvedValue([
      { userId: 0, enabled: false, push: true },
    ] as never)
    vi.mocked(unscopedDb.inboxNotification.createMany).mockRejectedValue(new Error('db blip'))

    await expect(
      handleInstantEmail({
        type: 'notification-instant',
        congregationId: 42,
        notificationType: 'territory.sync.completed',
        recipientId: 2,
        recipientRole: null,
        payload: '{}',
        deliveryId: 'd-2',
      }),
    ).rejects.toThrow('db blip')
  })

  it('keys an instant notice by the delivery notify() named, whatever the queue calls the job', async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([ON])

    await handleInstantEmail(
      {
        type: 'notification-instant',
        congregationId: 42,
        notificationType: 'board.document.deleted',
        recipientId: null,
        recipientRole: 'board-validator',
        payload: JSON.stringify({ title: 'Doc' }),
        deliveryId: 'd-3',
      },
      '17',
    )

    expect(vi.mocked(unscopedDb.inboxNotification.createMany).mock.calls[0]?.[0]).toMatchObject({
      data: [{ source: 'job:d-3' }],
    })
  })

  it('pushes only to who kept push on, never in a demo copy', async () => {
    vi.mocked(unscopedDb.inboxNotification.createMany).mockResolvedValue({ count: 1 })
    vi.mocked(unscopedDb.inboxNotification.findUnique).mockResolvedValue({ id: 5 } as never)
    vi.mocked(unscopedDb.pushDevice.findMany).mockResolvedValue([] as never)
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { ...ON, pushOff: false },
      { ...OFF, mailOff: false, pushOff: true },
    ])
    const instant = {
      type: 'notification-instant' as const,
      congregationId: 42,
      notificationType: 'board.document.deleted',
      recipientId: null,
      recipientRole: 'board-validator',
      payload: JSON.stringify({ title: 'Doc' }),
    }

    await handleInstantEmail({ ...instant, deliveryId: 'd-4' })

    // Its devices are looked up for the one who kept push on only.
    expect(
      vi
        .mocked(unscopedDb.pushDevice.findMany)
        .mock.calls.map(([args]) => (args as { where: { userId: number } }).where.userId),
    ).toEqual([1])

    vi.mocked(unscopedDb.pushDevice.findMany).mockClear()
    vi.mocked(resolveCongregation).mockResolvedValue({ ...CONGREGATION, demoExpiresAt: new Date() } as never)
    await handleInstantEmail({ ...instant, deliveryId: 'd-5' })

    expect(unscopedDb.pushDevice.findMany).not.toHaveBeenCalled()
  })

  // Push follows each recipient's choice by every path, not only an instant role's.
  it('pushes a named recipient’s and a digest’s notices, never to who turned push off or in a demo copy', async () => {
    vi.mocked(unscopedDb.inboxNotification.createMany).mockResolvedValue({ count: 1 })
    vi.mocked(unscopedDb.inboxNotification.findUnique).mockResolvedValue({ id: 5 } as never)
    vi.mocked(unscopedDb.pushDevice.findMany).mockResolvedValue([] as never)
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: null,
      locale: null,
      member: null,
    } as never)
    const looked = () => vi.mocked(unscopedDb.pushDevice.findMany).mock.calls.length
    const digest = (id: number) =>
      handleDigestEmail({
        type: 'notification-digest',
        congregationId: 42,
        recipientId: 7,
        events: [{ type: 'territory.sync.completed', entityType: 'X', entityId: id, payload: '{}' }],
        notificationEventIds: [id],
      })
    const instant = (deliveryId: string) =>
      handleInstantEmail({
        type: 'notification-instant',
        congregationId: 42,
        notificationType: 'territory.sync.completed',
        recipientId: 7,
        recipientRole: null,
        payload: '{}',
        deliveryId,
      })

    await instant('n-1')
    await digest(1)
    expect(looked()).toBe(2)

    vi.mocked(unscopedDb.notificationPreference.findMany).mockResolvedValue([
      { userId: 7, enabled: true, push: false },
    ] as never)
    await instant('n-2')
    await digest(2)
    expect(looked()).toBe(2)

    vi.mocked(unscopedDb.notificationPreference.findMany).mockResolvedValue([] as never)
    vi.mocked(resolveCongregation).mockResolvedValue({ ...CONGREGATION, demoExpiresAt: new Date() } as never)
    await instant('n-3')
    await digest(3)
    expect(looked()).toBe(2)
  })
})

describe('handleDigestEmail — a failure after the e-mails went out is never retried', () => {
  const event = (entityId: number, assignmentName: string) => ({
    type: 'programme.assignment.assigned',
    entityType: 'EventPart',
    entityId,
    payload: JSON.stringify({
      eventId: entityId,
      eventName: 'meeting',
      eventDate: '2026-07-20',
      assignmentName,
      role: 'speaker',
      link: '/board',
    }),
  })
  const digest = () => ({
    type: 'notification-digest' as const,
    congregationId: 42,
    recipientId: 7,
    events: [event(501, 'A'), event(502, 'B')],
    notificationEventIds: [11, 22],
  })

  it('logs and does not throw when the closing update fails after an e-mail left', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'Jean',
      member: null,
    } as never)
    vi.mocked(sendEmail)
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error('Resend 500'))
    vi.mocked(unscopedDb.notificationEvent.updateMany).mockRejectedValueOnce(new Error('connection reset'))

    const data = digest()
    await expect(handleDigestEmail(data, { finalAttempt: false })).resolves.toBeUndefined()
    expect(sendEmail).toHaveBeenCalledTimes(2)
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledTimes(1)
  })

  it('rethrows a lookup error that comes before any e-mail, so BullMQ retries the job', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockRejectedValue(new Error('connection reset'))

    const data = digest()
    await expect(handleDigestEmail(data, { finalAttempt: false })).rejects.toThrow('connection reset')
    expect(sendEmail).not.toHaveBeenCalled()
    // Nothing is marked failed yet: the retry decides.
    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
  })

  it('marks the notices failed on the final attempt instead of rethrowing', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockRejectedValue(new Error('connection reset'))

    const data = digest()
    await expect(handleDigestEmail(data, { finalAttempt: true })).resolves.toBeUndefined()
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [11, 22] } }, data: expect.objectContaining({ status: 'failed' }) }),
    )
  })

  it('keeps marking failed (no throw) when a lookup fails after an e-mail already left', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst)
      .mockResolvedValueOnce({ id: 7, email: 'user@test.org', firstname: 'Jean', member: null } as never)
      .mockRejectedValueOnce(new Error('connection reset'))
    vi.mocked(sendEmail).mockResolvedValue({} as never)

    const data = digest()
    await expect(handleDigestEmail(data, { finalAttempt: false })).resolves.toBeUndefined()
    expect(sendEmail).toHaveBeenCalledTimes(1)
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [22] } }, data: expect.objectContaining({ status: 'failed' }) }),
    )
  })
})

describe('handleDigestEmail — retries for a role digest and a named one', () => {
  const roleDigest = () => ({
    type: 'notification-digest' as const,
    congregationId: 42,
    recipientId: 0,
    events: [
      {
        type: 'board.document.created',
        entityType: 'BoardDocument',
        entityId: 901,
        payload: JSON.stringify({ title: 'Doc Y', documentId: 901 }),
      },
    ],
    notificationEventIds: [77],
  })

  it('a role digest whose first e-mail is refused is retried, not marked failed, before the final attempt', async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { userId: 1, email: 'a@test.org', firstname: 'Alice' },
      { userId: 2, email: 'b@test.org', firstname: 'Bob' },
    ] as never)
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error('Resend 500: upstream'))

    await expect(handleDigestEmail(roleDigest(), { finalAttempt: false })).rejects.toThrow('Resend 500')
    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
  })

  it('a role digest on its final attempt marks the notice failed and does not throw', async () => {
    vi.mocked(resolveRoleRecipients).mockResolvedValue([
      { userId: 1, email: 'a@test.org', firstname: 'Alice' },
    ] as never)
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error('Resend 500: upstream'))

    await expect(handleDigestEmail(roleDigest(), { finalAttempt: true })).resolves.toBeUndefined()
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [77] } }, data: expect.objectContaining({ status: 'failed' }) }),
    )
  })

  it('a named digest whose first e-mail is refused rethrows before the final attempt', async () => {
    vi.mocked(unscopedDb.userAccount.findFirst).mockResolvedValue({
      id: 7,
      email: 'user@test.org',
      firstname: 'Jean',
      member: null,
    } as never)
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error('Resend 500: upstream'))

    const data = {
      type: 'notification-digest' as const,
      congregationId: 42,
      recipientId: 7,
      events: [
        {
          type: 'board.document.created',
          entityType: 'BoardDocument',
          entityId: 902,
          payload: JSON.stringify({ title: 'Doc Z', documentId: 902 }),
        },
      ],
      notificationEventIds: [78],
    }
    await expect(handleDigestEmail(data, { finalAttempt: false })).rejects.toThrow('Resend 500')
    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
  })
})

describe('handleDigestEmail — a failure before any send on the final attempt', () => {
  const digest = () => ({
    type: 'notification-digest' as const,
    congregationId: 42,
    recipientId: 7,
    events: [
      {
        type: 'programme.assignment.assigned',
        entityType: 'EventPart',
        entityId: 801,
        payload: JSON.stringify({
          eventId: 1,
          eventName: 'meeting',
          eventDate: '2026-07-20',
          assignmentName: 'A',
          role: 'speaker',
          link: '/board',
        }),
      },
    ],
    notificationEventIds: [61],
  })

  it('marks the notices still sent as failed, then rethrows, so the job ends failed and nothing stays sent', async () => {
    vi.mocked(resolveCongregation).mockRejectedValueOnce(new Error('connection reset'))

    await expect(handleDigestEmail(digest(), { finalAttempt: true })).rejects.toThrow('connection reset')
    expect(unscopedDb.notificationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [61] }, status: 'sent' },
        data: expect.objectContaining({ status: 'failed' }),
      }),
    )
  })

  it('leaves the notices alone and rethrows before the final attempt', async () => {
    vi.mocked(resolveCongregation).mockRejectedValueOnce(new Error('connection reset'))

    await expect(handleDigestEmail(digest(), { finalAttempt: false })).rejects.toThrow('connection reset')
    expect(unscopedDb.notificationEvent.updateMany).not.toHaveBeenCalled()
  })
})
