import { beforeEach, describe, expect, it, vi } from 'vitest'

// The notices a publication or a withdrawal sends after its transaction committed (fireReleaseNotifications,
// fireCancellationNotifications). The publishing itself is schedule-status's and event-publishing's tests: an event
// has no status to flip (author rule, 2026-12-06).

vi.mock('~/shared/infra/db.server', () => {
  const unscopedDb = {}
  return {
    unscopedDb,
    withScope: vi.fn(async (_congregationId: number, fn: (tx: unknown) => unknown) => fn(unscopedDb)),
  }
})

vi.mock('./notify-assignment.server', async importOriginal => {
  const actual = await importOriginal<typeof import('./notify-assignment.server')>()
  return { ...actual, notifyAssignment: vi.fn() }
})

const { fireReleaseNotifications, fireCancellationNotifications } = await import('./event-status.server')
const { notifyAssignment } = await import('./notify-assignment.server')

const nctx = { locale: 'fr-FR', timezone: 'Europe/Paris' }
beforeEach(() => {
  vi.resetAllMocks()
})

describe('fireReleaseNotifications', () => {
  const eventShape = { id: 42, name: 'Réunion', startDate: new Date(2026, 3, 14), templateId: 7 }
  const speakerTarget = {
    entityType: 'Item' as const,
    entityId: 100,
    assignmentName: 'Perle',
    memberId: 5,
    role: 'speaker' as const,
  }
  const readerTarget = { ...speakerTarget, memberId: 6, role: 'reader' as const }

  it('does nothing when the targets array is empty', async () => {
    await fireReleaseNotifications(eventShape, [], 1, 5, nctx)
    expect(notifyAssignment).not.toHaveBeenCalled()
  })

  it('calls notifyAssignment once per target with the assigned type', async () => {
    await fireReleaseNotifications(eventShape, [speakerTarget, readerTarget], 1, 5, nctx)

    expect(notifyAssignment).toHaveBeenCalledTimes(2)
    const first = vi.mocked(notifyAssignment).mock.calls[0]
    const second = vi.mocked(notifyAssignment).mock.calls[1]
    expect(first[2]).toMatchObject({ memberId: 5, role: 'speaker', type: 'programme.assignment.assigned' })
    expect(second[2]).toMatchObject({ memberId: 6, role: 'reader', type: 'programme.assignment.assigned' })
  })

  // The room of a part held in several reaches the notice (#706): the e-mail names it.
  it('passes a target’s room to its notice, on publishing and on deleting', async () => {
    const room = { name: 'Salle B', isMain: false }
    await fireReleaseNotifications(eventShape, [{ ...speakerTarget, room }], 1, 5, nctx)
    await fireCancellationNotifications(eventShape, [{ ...speakerTarget, room }], 1, 5, nctx)
    const rooms = vi.mocked(notifyAssignment).mock.calls.map(call => (call[1] as { room?: unknown }).room)
    expect(rooms).toEqual([room, room])
  })

  it('tells each target « Attribution annulée » when a published schedule is deleted (D41)', async () => {
    await fireCancellationNotifications(eventShape, [speakerTarget, readerTarget], 1, 5, nctx)
    const types = vi.mocked(notifyAssignment).mock.calls.map(call => call[2].type)
    expect(types).toEqual(['programme.assignment.unassigned', 'programme.assignment.unassigned'])
  })

  // Pin for the entityType / entityId / assignmentName threading from
  // notifyTargets → notify ctx. A regression that dropped the spread override
  // would send notifications with entityId:0 (base value), colliding on the
  // debounce key and losing all but one recipient.
  it('threads entityType / entityId / assignmentName into each per-target context', async () => {
    await fireReleaseNotifications(
      eventShape,
      [
        speakerTarget,
        {
          entityType: 'Item' as const,
          entityId: 200,
          assignmentName: 'Accueil',
          memberId: 9,
          role: 'servant',
        },
      ],
      1,
      5,
      nctx,
    )

    const partCtx = vi.mocked(notifyAssignment).mock.calls[0][1]
    const svcCtx = vi.mocked(notifyAssignment).mock.calls[1][1]
    expect(partCtx).toMatchObject({
      entityType: 'Item',
      entityId: 100,
      assignmentName: 'Perle',
    })
    expect(svcCtx).toMatchObject({
      entityType: 'Item',
      entityId: 200,
      assignmentName: 'Accueil',
    })
  })

  // Every target gets its own fresh withScope — one failure never poisons a
  // tx that another notify shares.
  it('opens a fresh withScope per target', async () => {
    const { withScope } = await import('~/shared/infra/db.server')
    await fireReleaseNotifications(eventShape, [speakerTarget, readerTarget], 1, 5, nctx)

    expect(withScope).toHaveBeenCalledTimes(2)
    for (const call of vi.mocked(withScope).mock.calls) {
      expect(call[0]).toBe(1)
    }
  })

  it('swallows and logs errors from a single target without aborting the others', async () => {
    vi.mocked(notifyAssignment)
      .mockRejectedValueOnce(new Error('queue down'))
      .mockResolvedValue(undefined as never)

    await expect(fireReleaseNotifications(eventShape, [speakerTarget, readerTarget], 1, 5, nctx)).resolves.not.toThrow()

    expect(notifyAssignment).toHaveBeenCalledTimes(2)
  })
})
