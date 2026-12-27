import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({ unscopedDb: { userAccount: { findUnique: vi.fn() } } }))
vi.mock('~/shared/domain/congregation.server', () => ({
  resolveCongregation: vi.fn(async () => ({ baseUrl: 'https://lyon.example.test', displayName: 'Lyon' })),
}))
vi.mock('./email-verification.server', () => ({ createEmailVerificationToken: vi.fn(async () => 'raw-token') }))
vi.mock('./send-verification-email.server', () => ({ sendVerificationEmail: vi.fn(async () => true) }))

const { sendVerificationLink } = await import('./send-verification-link.server')
const { sendVerificationEmail } = await import('./send-verification-email.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

beforeEach(() => {
  vi.mocked(sendVerificationEmail).mockClear()
  vi.mocked(db.userAccount.findUnique).mockResolvedValue({
    email: 'admin@example.test',
    congregationId: 5,
    member: null,
  } as never)
})

describe('sendVerificationLink', () => {
  it('sends the link at the address of the congregation', async () => {
    expect(await sendVerificationLink(1)).toBe(true)

    const [userId, email] = vi.mocked(sendVerificationEmail).mock.calls[0] ?? []
    expect(userId).toBe(1)
    expect(renderToStaticMarkup(email)).toContain('https://lyon.example.test/verify-email/raw-token')
  })

  it('says when the e-mail did not leave', async () => {
    vi.mocked(sendVerificationEmail).mockResolvedValueOnce(false)

    expect(await sendVerificationLink(1)).toBe(false)
  })

  it('sends nothing for an account that is gone', async () => {
    vi.mocked(db.userAccount.findUnique).mockResolvedValue(null as never)

    expect(await sendVerificationLink(1)).toBe(false)
    expect(sendVerificationEmail).not.toHaveBeenCalled()
  })
})
