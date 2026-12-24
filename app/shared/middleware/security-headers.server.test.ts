import { afterEach, describe, expect, it } from 'vitest'

import {
  applySecurityHeaders,
  buildContentSecurityPolicy,
  CSP_REPORT_PATH,
  generateNonce,
  getStrictTransportSecurity,
  isSecureRequest,
  nonceContext,
  securityHeaders,
} from '~/shared/middleware/security-headers.server'

describe('generateNonce', () => {
  it('returns a non-empty value', () => {
    expect(generateNonce().length).toBeGreaterThan(0)
  })

  it('returns a different value on each call', () => {
    expect(generateNonce()).not.toBe(generateNonce())
  })
})

describe('buildContentSecurityPolicy', () => {
  it('embeds the given nonce in the script-src directive', () => {
    const csp = buildContentSecurityPolicy('abc123')

    expect(csp).toContain("script-src 'self' 'nonce-abc123'")
  })

  it('blocks framing and locks down base-uri and objects', () => {
    const csp = buildContentSecurityPolicy('abc123')

    expect(csp).toContain("frame-ancestors 'self'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
  })

  it('allows the external origins the app depends on, and no map service', () => {
    const csp = buildContentSecurityPolicy('abc123')

    // Google Fonts, for the board documents' typefaces.
    expect(csp).toContain('https://fonts.googleapis.com')
    expect(csp).toContain('https://fonts.gstatic.com')
    // The maps come from the instance itself: nothing of Google Maps loads in the browser.
    expect(csp).not.toContain('maps.googleapis.com')
    expect(csp).not.toContain('maps.gstatic.com')
    expect(csp).not.toContain('ggpht.com')
  })

  it('scopes each external origin to the correct directive', () => {
    const directives = new Map(
      buildContentSecurityPolicy('abc123')
        .split('; ')
        .map(directive => {
          const [name, ...values] = directive.split(' ')
          return [name, values.join(' ')]
        }),
    )

    expect(directives.get('default-src')).toBe("'self'")
    expect(directives.get('script-src')).toBe("'self' 'nonce-abc123' 'report-sample'")
    expect(directives.get('style-src')).toBe("'self' 'unsafe-inline' https://fonts.googleapis.com")
    expect(directives.get('frame-src')).toBe("'self' blob:")
    expect(directives.get('connect-src')).toBe("'self'")
    expect(directives.get('img-src')).toBe("'self' data: blob:")
    expect(directives.get('form-action')).toBe("'self'")
    // MapLibre and pdf.js run their workers from the app's own files.
    expect(directives.get('worker-src')).toBe("'self'")
    // The UI typeface is self-hosted; Google Fonts still serves the board documents' typefaces.
    expect(directives.get('font-src')).toBe("'self' https://fonts.gstatic.com")
  })

  it("asks for a sample of the blocked inline code with 'report-sample'", () => {
    const scriptSrc = buildContentSecurityPolicy('abc123')
      .split('; ')
      .find(directive => directive.startsWith('script-src '))

    expect(scriptSrc).toContain("'report-sample'")
  })

  it('sends violation reports to the collector with report-uri, not report-to', () => {
    const directives = buildContentSecurityPolicy('abc123').split('; ')

    expect(directives).toContain(`report-uri ${CSP_REPORT_PATH}`)
    expect(directives.some(directive => directive.startsWith('report-to'))).toBe(false)
  })
})

describe('getStrictTransportSecurity', () => {
  afterEach(() => {
    delete process.env.UNITAE_HSTS_HEADER
  })

  it('defaults to a subdomain-agnostic policy', () => {
    delete process.env.UNITAE_HSTS_HEADER

    const value = getStrictTransportSecurity()

    expect(value).toContain('max-age=')
    expect(value).not.toContain('includeSubDomains')
    expect(value).not.toContain('preload')
  })

  it('honours a UNITAE_HSTS_HEADER override verbatim', () => {
    process.env.UNITAE_HSTS_HEADER = 'max-age=31536000; includeSubDomains; preload'

    expect(getStrictTransportSecurity()).toBe('max-age=31536000; includeSubDomains; preload')
  })

  it('ignores a malformed override rather than emitting an invalid header', () => {
    // A stray newline (e.g. from multi-line env interpolation) would make Headers.set throw.
    process.env.UNITAE_HSTS_HEADER = 'max-age=63072000;\n includeSubDomains'

    const value = getStrictTransportSecurity()

    expect(value).toBe('max-age=63072000')
    // The returned value is always a header Headers.set will accept.
    expect(() => new Headers().set('Strict-Transport-Security', value)).not.toThrow()
  })

  it('flows the override through applySecurityHeaders', () => {
    process.env.UNITAE_HSTS_HEADER = 'max-age=100; includeSubDomains'
    const headers = new Headers()

    applySecurityHeaders(headers, { nonce: 'n', isSecure: true })

    expect(headers.get('Strict-Transport-Security')).toBe('max-age=100; includeSubDomains')
  })
})

describe('isSecureRequest', () => {
  it('trusts the X-Forwarded-Proto header set by a TLS-terminating proxy', () => {
    const request = new Request('http://internal:8080/', { headers: { 'x-forwarded-proto': 'https' } })

    expect(isSecureRequest(request)).toBe(true)
  })

  it('treats a direct https URL as secure', () => {
    expect(isSecureRequest(new Request('https://unitae.app/'))).toBe(true)
  })

  it('treats a plain http request as insecure', () => {
    expect(isSecureRequest(new Request('http://localhost:3000/'))).toBe(false)
  })
})

describe('applySecurityHeaders', () => {
  it('sets the hardening headers', () => {
    const headers = new Headers()

    applySecurityHeaders(headers, { nonce: 'n0nce', isSecure: true })

    expect(headers.get('X-Frame-Options')).toBe('DENY')
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
    expect(headers.get('Permissions-Policy')).toContain('camera=()')
    // Kept open for the maps "locate me" control — guard against a blanket lock-down.
    expect(headers.get('Permissions-Policy')).toContain('geolocation=(self)')
    expect(headers.get('Content-Security-Policy')).toContain("'nonce-n0nce'")
  })

  it('enforces the CSP', () => {
    const headers = new Headers()

    applySecurityHeaders(headers, { nonce: 'n', isSecure: true })

    expect(headers.get('Content-Security-Policy')).toBeTruthy()
    expect(headers.get('Content-Security-Policy-Report-Only')).toBeNull()
  })

  it('lets a page show the PDF a person just picked, which is framed from memory', () => {
    const headers = new Headers()

    applySecurityHeaders(headers, { nonce: 'n', isSecure: true })

    expect(headers.get('Content-Security-Policy')).toContain("frame-src 'self' blob:")
  })

  it('sets HSTS only over a secure connection', () => {
    const secure = new Headers()
    applySecurityHeaders(secure, { nonce: 'n', isSecure: true })
    expect(secure.get('Strict-Transport-Security')).toContain('max-age=')

    const insecure = new Headers()
    applySecurityHeaders(insecure, { nonce: 'n', isSecure: false })
    expect(insecure.get('Strict-Transport-Security')).toBeNull()
  })
})

describe('securityHeaders middleware', () => {
  function fakeContext() {
    const store = new Map<unknown, unknown>()
    return {
      set: (key: unknown, value: unknown) => store.set(key, value),
      get: (key: unknown) => store.get(key),
    }
  }

  it('applies the headers to the downstream response', async () => {
    const middleware = securityHeaders()
    const context = fakeContext()
    const request = new Request('https://unitae.app/dashboard')

    const response = await middleware({ request, context }, async () => new Response('ok'))

    expect(response.headers.get('X-Frame-Options')).toBe('DENY')
    expect(response.headers.get('Strict-Transport-Security')).toContain('max-age=')
  })

  it('uses the same nonce in the CSP header and the shared context', async () => {
    const middleware = securityHeaders()
    const context = fakeContext()
    const request = new Request('https://unitae.app/dashboard')

    const response = await middleware({ request, context }, async () => new Response('ok'))

    const nonce = context.get(nonceContext)
    expect(nonce).toBeTruthy()
    expect(response.headers.get('Content-Security-Policy')).toContain(`'nonce-${nonce}'`)
  })

  it('still hardens a thrown redirect response', async () => {
    const middleware = securityHeaders()
    const context = fakeContext()
    const request = new Request('https://unitae.app/private')

    const redirect = new Response(null, { status: 302, headers: { Location: '/login' } })

    await expect(middleware({ request, context }, async () => Promise.reject(redirect))).rejects.toBe(redirect)
    expect(redirect.headers.get('X-Frame-Options')).toBe('DENY')
  })

  it('re-throws a non-Response error untouched', async () => {
    const middleware = securityHeaders()
    const context = fakeContext()
    const request = new Request('https://unitae.app/boom')

    const failure = new Error('loader exploded')

    await expect(middleware({ request, context }, async () => Promise.reject(failure))).rejects.toBe(failure)
  })

  it('never masks a response whose headers are immutable', async () => {
    const middleware = securityHeaders()
    const context = fakeContext()
    const request = new Request('https://unitae.app/redirect')

    // Response.redirect produces an immutable header guard — headers.set throws.
    const immutable = Response.redirect('https://unitae.app/login', 302)

    const response = await middleware({ request, context }, async () => immutable)

    // The original response survives instead of being replaced by a crash.
    expect(response).toBe(immutable)
    expect(response.status).toBe(302)
    // Proves the catch path was actually taken: hardening was attempted and skipped,
    // not silently succeeded (would fail loudly if the runtime ever made these mutable).
    expect(response.headers.get('X-Frame-Options')).toBeNull()
  })
})
