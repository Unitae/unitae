import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: { userAccount: { findFirst: vi.fn() } },
}))
vi.mock('~/shared/domain/congregation.server', () => ({
  resolveCongregation: vi.fn(),
}))
vi.mock('~/shared/infra/mailer.server', () => ({
  sendEmail: vi.fn(),
}))
vi.mock('~/shared/infra/logger.server', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}))

const { sendTwoFactorChangedEmail } = await import('./send-two-factor-changed-email.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')
const { resolveCongregation } = await import('~/shared/domain/congregation.server')
const { sendEmail } = await import('~/shared/infra/mailer.server')

const account = {
  id: 42,
  email: 'ana@example.test',
  congregationId: 7,
  member: { firstname: 'Ana' },
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(resolveCongregation).mockResolvedValue({
    displayName: 'Congrégation',
    emailFrom: 'no-reply@example.test',
    locale: 'fr',
  } as never)
  vi.mocked(sendEmail).mockResolvedValue(undefined as never)
})

describe('sendTwoFactorChangedEmail', () => {
  it('tells the account’s own address that its two-step verification changed', async () => {
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(account as never)

    expect(await sendTwoFactorChangedEmail(42, 'disabled')).toBe(true)

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'ana@example.test', from: 'no-reply@example.test' }),
    )
  })

  it('sends nothing for an account that does not exist', async () => {
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(null)

    expect(await sendTwoFactorChangedEmail(42, 'reset')).toBe(false)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('reports a failed send without throwing, so the change itself still stands', async () => {
    vi.mocked(db.userAccount.findFirst).mockResolvedValue(account as never)
    vi.mocked(sendEmail).mockRejectedValue(new Error('smtp down'))

    expect(await sendTwoFactorChangedEmail(42, 'enabled')).toBe(false)
  })

  it('reports a failed lookup without throwing either', async () => {
    vi.mocked(db.userAccount.findFirst).mockRejectedValue(new Error('connection reset'))

    await expect(sendTwoFactorChangedEmail(42, 'enabled')).resolves.toBe(false)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('writes in the account’s own language, whatever the congregation’s', async () => {
    // An English account in a French congregation gets the English notice.
    vi.mocked(db.userAccount.findFirst).mockResolvedValue({ ...account, locale: 'en' } as never)

    await sendTwoFactorChangedEmail(42, 'disabled')

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Two-step verification changed on your account' }),
    )
  })

  it('falls back to the congregation’s language for an account without its own', async () => {
    vi.mocked(db.userAccount.findFirst).mockResolvedValue({ ...account, locale: null } as never)

    await sendTwoFactorChangedEmail(42, 'disabled')

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'La vérification en deux étapes de votre compte a changé' }),
    )
  })
})
