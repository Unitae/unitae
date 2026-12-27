import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Two accounts in two congregations: a link must carry its own account's token, to its own congregation's address.
type Account = { email: string; congregationId: number; firstname: string | null; member: object | null }
const accounts: Record<number, Account> = {
  1: { email: 'other@example.test', congregationId: 5, firstname: 'Paul', member: null },
  2: { email: 'admin@example.test', congregationId: 6, firstname: null, member: null },
}

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    userAccount: {
      // Answers only what is selected, as Prisma does.
      findUnique: vi.fn(async ({ where, select }: { where: { id: number }; select: object }) => {
        const account = accounts[where.id]
        if (account == null) return null
        return Object.fromEntries(Object.entries(account).filter(([field]) => field in select))
      }),
    },
  },
}))
vi.mock('~/shared/domain/congregation.server', () => ({
  resolveCongregation: vi.fn(async (id: number) => ({ baseUrl: `https://c${id}.example.test`, displayName: `C${id}` })),
}))
vi.mock('./email-verification.server', () => ({
  createEmailVerificationToken: vi.fn(async (userId: number) => `token-of-${userId}`),
  discardEmailVerificationToken: vi.fn(async () => undefined),
}))
vi.mock('./send-verification-email.server', () => ({ sendVerificationEmail: vi.fn(async () => true) }))
vi.mock('~/shared/infra/logger.server', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

const { sendVerificationLink } = await import('./send-verification-link.server')
const { createEmailVerificationToken, discardEmailVerificationToken } = await import('./email-verification.server')
const { sendVerificationEmail } = await import('./send-verification-email.server')
const { runWithLocale } = await import('~/shared/utils/locale-scope.server')
const m = await import('~/i18n/paraglide/messages')

function sentBody() {
  const [, email] = vi.mocked(sendVerificationEmail).mock.calls[0] ?? []
  return renderToStaticMarkup(email)
}

beforeEach(() => vi.clearAllMocks())

describe('sendVerificationLink', () => {
  it('sends the account its own link, at the address of its congregation', async () => {
    expect(await sendVerificationLink(2)).toBe(true)

    expect(vi.mocked(sendVerificationEmail).mock.calls[0]?.[0]).toBe(2)
    expect(sentBody()).toContain('https://c6.example.test/verify-email/token-of-2')
    expect(discardEmailVerificationToken).not.toHaveBeenCalled()
  })

  // A new admin has no name yet.
  it.each([
    ['the address when the account has no name', 2, 'admin@example.test'],
    ['the account’s own first name', 1, 'Paul'],
  ])('greets with %s', async (_case, userId, name) => {
    await sendVerificationLink(userId)

    expect(sentBody()).toContain(m.email_verify_greeting({ name }))
  })

  // The visitor who registers may read another language than the one they chose for the congregation.
  it('leaves the body’s language to the sender', async () => {
    await runWithLocale('fr', () => sendVerificationLink(2))

    const body = await runWithLocale('en', async () => sentBody())
    expect(body).toContain(m.email_verify_heading({}, { locale: 'en' }))
    expect(body).not.toContain(m.email_verify_heading({}, { locale: 'fr' }))
  })

  it('forgets a link that did not leave, so another may be asked for at once', async () => {
    vi.mocked(sendVerificationEmail).mockResolvedValueOnce(false)

    expect(await sendVerificationLink(2)).toBe(false)
    expect(discardEmailVerificationToken).toHaveBeenCalledWith('token-of-2')
  })

  it('answers false rather than throwing when the link cannot be created', async () => {
    vi.mocked(createEmailVerificationToken).mockRejectedValueOnce(new Error('boom'))

    expect(await sendVerificationLink(2)).toBe(false)
  })

  it('sends nothing for an account that is gone', async () => {
    expect(await sendVerificationLink(3)).toBe(false)
    expect(sendVerificationEmail).not.toHaveBeenCalled()
  })
})
