import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getUserPreferences, pushHidesDetailsOf, setPushHidesDetails, togglePreference } from './preferences.server'

const mockDb = {
  notificationPreference: {
    findMany: vi.fn(),
    upsert: vi.fn(),
  },
  userAccount: { findFirst: vi.fn(), updateMany: vi.fn() },
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('getUserPreferences', () => {
  it('returns all preferences for a user', async () => {
    const expected = [
      { notificationType: 'board.document.created', enabled: false, push: true },
      { notificationType: 'board.*', enabled: true, push: false },
    ]
    mockDb.notificationPreference.findMany.mockResolvedValue(expected)

    const result = await getUserPreferences(mockDb as never, 1)

    expect(result).toEqual(expected)
    expect(mockDb.notificationPreference.findMany).toHaveBeenCalledWith({
      where: { userId: 1 },
      select: { notificationType: true, enabled: true, push: true },
    })
  })
})

describe('togglePreference', () => {
  it('upserts a preference row with the correct compound key', async () => {
    mockDb.notificationPreference.upsert.mockResolvedValue({ id: 1 })

    await togglePreference(mockDb as never, 1, 5, 'board.document.created', false, 'email')

    expect(mockDb.notificationPreference.upsert).toHaveBeenCalledWith({
      where: {
        userId_notificationType_congregationId: {
          userId: 1,
          notificationType: 'board.document.created',
          congregationId: 5,
        },
      },
      create: expect.objectContaining({
        userId: 1,
        notificationType: 'board.document.created',
        enabled: false,
      }),
      update: { enabled: false },
    })
  })
})

describe('togglePreference by channel', () => {
  it('turns push off for a type, leaving its e-mail as it was', async () => {
    await togglePreference(mockDb as never, 1, 5, 'board.document.created', false, 'push')

    const [args] = mockDb.notificationPreference.upsert.mock.calls[0] ?? []
    expect(args.create).toEqual({
      userId: 1,
      notificationType: 'board.document.created',
      congregationId: 5,
      push: false,
    })
    expect(args.update).toEqual({ push: false })
  })
})

describe('hiding the detail of pushes', () => {
  const reader = { congregationId: 5, userId: 1 }

  it('is the reader’s own setting, unknown when the account cannot be read', async () => {
    mockDb.userAccount.findFirst.mockResolvedValue(null)

    expect(await pushHidesDetailsOf(mockDb as never, reader)).toBeNull()
    expect(mockDb.userAccount.findFirst.mock.calls[0]?.[0]?.where).toEqual({ id: 1, congregationId: 5 })
  })

  it('is saved for the reader’s account only, and says when nothing was', async () => {
    mockDb.userAccount.updateMany.mockResolvedValue({ count: 1 })
    expect(await setPushHidesDetails(mockDb as never, reader, true)).toBe(true)
    mockDb.userAccount.updateMany.mockResolvedValue({ count: 0 })
    expect(await setPushHidesDetails(mockDb as never, reader, true)).toBe(false)

    expect(mockDb.userAccount.updateMany).toHaveBeenCalledWith({
      where: { id: 1, congregationId: 5 },
      data: { pushHidesDetails: true },
    })
  })
})
