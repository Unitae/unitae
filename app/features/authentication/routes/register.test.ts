import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// In-memory congregation "database": registration adds to it, so tests assert on whether a
// congregation was created rather than on spy call counts.
const { congregations, takenEmails, provisioning, instance, flash } = vi.hoisted(() => ({
  congregations: [] as { name: string; emailConfirmed: boolean }[],
  takenEmails: new Set<string>(),
  provisioning: { fails: false },
  // The instance around the form: whether it sends e-mail, has an account yet, has room for a registration, and
  // whether the confirmation link leaves.
  instance: { emails: true, empty: false, gate: { limited: false } as object, linkLeaves: true },
  flash: vi.fn(),
}))

vi.mock('~/features/authentication/server/register-congregation.server', () => ({
  registerCongregation: vi.fn(
    (name: string, _slug: string, email: string, _p: string, _l: string, { emailConfirmed }) => {
      if (takenEmails.has(email)) return Promise.resolve({ error: 'email_taken' })
      if (provisioning.fails) return Promise.resolve({ error: 'provision_failed' })
      congregations.push({ name, emailConfirmed })
      return Promise.resolve({ userId: 42 })
    },
  ),
}))

vi.mock('~/features/authentication/server/rate-limit.server', () => ({
  guardRegistration: vi.fn(async () => instance.gate),
}))
vi.mock('~/features/authentication/server/need-setup-process.server', () => ({
  needSetupProcess: vi.fn(async () => instance.empty),
}))
vi.mock('~/features/authentication/server/send-verification-link.server', () => ({
  sendVerificationLink: vi.fn(async () => instance.linkLeaves),
}))
vi.mock('~/shared/infra/mailer.server', () => ({ isEmailConfigured: () => instance.emails }))

vi.mock('~/features/authentication/server/password-policy.server', () => ({
  checkNewPasswordPolicy: vi.fn(async () => null),
}))

vi.mock('~/features/authentication/server/session.server', () => ({
  getSession: vi.fn(async () => ({ get: vi.fn(), flash })),
  commitSession: vi.fn(async () => '__session=committed'),
  establishAuthenticatedSession: vi.fn(async () => undefined),
}))

const { action } = await import('./register')
const { guardRegistration } = await import('~/features/authentication/server/rate-limit.server')
const { checkNewPasswordPolicy } = await import('~/features/authentication/server/password-policy.server')
const { sendVerificationLink } = await import('~/features/authentication/server/send-verification-link.server')
const { establishAuthenticatedSession } = await import('~/features/authentication/server/session.server')
const m = await import('~/i18n/paraglide/messages')

const PASSWORD = 'Str0ng-Register-Passphrase-42'

function registerRequest(name = 'Intruder Congregation', headers: Record<string, string> = {}) {
  const body = new URLSearchParams({
    'congregation-name': name,
    locale: 'fr',
    email: 'intruder@example.com',
    password: PASSWORD,
  })
  return new Request('https://unitae.example.test/register', { method: 'POST', body, headers })
}

async function respond(request: Request): Promise<Response> {
  try {
    const result = await action({ request, params: {}, context: {} } as Parameters<typeof action>[0])
    if (result instanceof Response) return result
    throw new Error(`expected a redirect Response, got ${JSON.stringify(result)}`)
  } catch (thrown) {
    if (thrown instanceof Response) return thrown
    throw thrown
  }
}

beforeEach(() => {
  congregations.length = 0
  takenEmails.clear()
  provisioning.fails = false
  Object.assign(instance, { emails: true, empty: false, gate: { limited: false }, linkLeaves: true })
  vi.clearAllMocks()
})

type Refusal = {
  init: { status: number }
  data: { error: Record<string, string[]>; initialValue: Record<string, string> }
}

async function refusal(request = registerRequest()): Promise<Refusal> {
  return (await action({ request, params: {}, context: {} } as Parameters<typeof action>[0])) as unknown as Refusal
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('register action', () => {
  it('registers a congregation in multi-tenant mode', async () => {
    vi.stubEnv('UNITAE_MULTI_TENANT', 'true')

    const response = await respond(registerRequest())

    // The address is confirmed from the link before the congregation can be used.
    expect(response.headers.get('Location')).toBe('/verify-email')
    expect(congregations).toEqual([{ name: 'Intruder Congregation', emailConfirmed: false }])
    expect(flash).not.toHaveBeenCalled()
    expect(sendVerificationLink).toHaveBeenCalledWith(42)
    // « Check your mail » is for a signed-in person.
    expect(establishAuthenticatedSession).toHaveBeenCalledWith(expect.anything(), 42)
    expect(response.headers.get('Set-Cookie')).toBe('__session=committed')
  })

  it('counts the registration against the client address the server resolved', async () => {
    vi.stubEnv('UNITAE_MULTI_TENANT', 'true')

    await respond(
      registerRequest(undefined, { 'x-unitae-client-ip': '203.0.113.77', 'x-forwarded-for': '198.51.100.1' }),
    )

    expect(guardRegistration).toHaveBeenCalledWith('203.0.113.77')
  })

  it('does not count a form it refuses: a weak password, a name that makes no address', async () => {
    vi.stubEnv('UNITAE_MULTI_TENANT', 'true')
    vi.mocked(checkNewPasswordPolicy).mockResolvedValueOnce('too weak')

    expect((await refusal()).init.status).toBe(400)
    expect((await refusal(registerRequest('!!!'))).init.status).toBe(400)

    expect(guardRegistration).not.toHaveBeenCalled()
    expect(congregations).toEqual([])
  })

  // Waiting for a link there could lock out everyone.
  it.each([
    ['an instance that sends no e-mail', { emails: false }],
    ['the first account of a new instance', { empty: true }],
  ])('confirms the address at once for %s', async (_case, state) => {
    vi.stubEnv('UNITAE_MULTI_TENANT', 'true')
    Object.assign(instance, state)

    const response = await respond(registerRequest())

    expect(response.headers.get('Location')).toBe('/')
    expect(congregations).toEqual([{ name: 'Intruder Congregation', emailConfirmed: true }])
    expect(sendVerificationLink).not.toHaveBeenCalled()
  })

  it('says so on the next page when the link did not leave, the congregation being created', async () => {
    vi.stubEnv('UNITAE_MULTI_TENANT', 'true')
    instance.linkLeaves = false

    const response = await respond(registerRequest())

    expect(response.headers.get('Location')).toBe('/verify-email')
    expect(flash).toHaveBeenCalledWith('error', m.auth_email_send_error())
  })

  it.each([
    ['rate-limited', 429, m.auth_day_limit_error()],
    ['unavailable', 503, m.auth_service_unavailable_error()],
  ])('creates nothing when the limit answers %s, and keeps what was typed', async (reason, status, message) => {
    vi.stubEnv('UNITAE_MULTI_TENANT', 'true')
    instance.gate = { limited: true, reason }

    const result = await refusal()

    expect(result.init.status).toBe(status)
    expect(result.data.error['']).toEqual([message])
    expect(result.data.initialValue.email).toBe('intruder@example.com')
    expect(congregations).toEqual([])
  })

  it('keeps what was typed and says under the email field that it is taken, creating nothing', async () => {
    vi.stubEnv('UNITAE_MULTI_TENANT', 'true')
    takenEmails.add('intruder@example.com')

    const result = await refusal()

    expect(result.init.status).toBe(409)
    expect(result.data.error.email).toEqual([m.auth_register_email_taken_error()])
    expect(result.data.initialValue['congregation-name']).toBe('Intruder Congregation')
    expect(congregations).toEqual([])
  })

  it('says the creation failed above the form, keeping what was typed', async () => {
    vi.stubEnv('UNITAE_MULTI_TENANT', 'true')
    provisioning.fails = true

    const result = await refusal()

    expect(result.init.status).toBe(400)
    expect(result.data.error['']).toEqual([m.auth_register_generic_error()])
    expect(result.data.initialValue.email).toBe('intruder@example.com')
    expect(congregations).toEqual([])
  })

  // The action repeats the loader's multi-tenant check: React Router does not run the loader before
  // an action.
  it('refuses on a single-tenant instance, without creating a congregation', async () => {
    vi.stubEnv('UNITAE_MULTI_TENANT', '')

    const response = await respond(registerRequest())

    expect(response.headers.get('Location')).toBe('/login')
    expect(congregations).toEqual([])
  })
})
