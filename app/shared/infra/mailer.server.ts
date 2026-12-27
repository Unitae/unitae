import type { CreateEmailOptions, CreateEmailResponseSuccess } from 'resend'
import { Resend } from 'resend'
import { createLogger } from './logger.server'

const logger = createLogger('mailer')

// Lazy so `new Resend(undefined)` — which throws — doesn't run at module
// load time in tests that pull this in transitively before mocks are set up.

let _instance: Resend | undefined

function getMailer(): Resend {
  if (!_instance) {
    _instance = new Resend(process.env.RESEND_API_KEY)
  }
  return _instance
}

export const mailer = new Proxy({} as Resend, {
  get(_target, prop, receiver) {
    return Reflect.get(getMailer(), prop, receiver)
  },
})

/** Whether this installation can send e-mail at all: a self-hosted one may run without a Resend key. */
export function isEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY)
}

/**
 * Sends an email, throwing when Resend refuses it. Recipients at the demo's invented domains (below) are dropped first;
 * with no real recipient left it sends nothing and returns `null`.
 *
 * `mailer.emails.send` resolves on API-level rejections (unverified sending
 * domain, malformed `from`, rate limit) and reports them through the `error`
 * field rather than throwing. Callers that only `await` the promise therefore
 * read every rejection as a success. Always send through this wrapper so a
 * refusal reaches the caller's catch block — the notification worker relies on
 * a thrown error to mark the event `failed` and to trigger the BullMQ retry.
 *
 * `timeoutMs` is for a page that waits for the answer: past it the send is given up and throws. The message may still
 * have left, so a caller that retries by itself must not set it without an `idempotencyKey`.
 *
 * `idempotencyKey` (256 characters at most) names the message for a caller that may send it again without knowing
 * whether it left: Resend sends one message per key and, for 24 hours, answers a repeat without sending. A repeat whose
 * content changed in between is refused by Resend: this returns `null`, and logs it with `about`, which says whose
 * message it was (the key alone names nobody).
 */
export async function sendEmail(
  options: CreateEmailOptions,
  send: SendOptions = {},
): Promise<CreateEmailResponseSuccess | null> {
  const cc = options.cc === undefined ? [] : deliverable(options.cc)
  const bcc = options.bcc === undefined ? [] : deliverable(options.bcc)
  // The main recipient invented but a copy real (a coordinator in copy of a placeholder address): the copy becomes
  // the recipient, rather than losing a message the caller reports as sent.
  const listed = deliverable(options.to)
  const promoted = listed.length === 0
  const to = promoted ? cc : listed
  // Nobody real left (the demo's people and speakers): nothing to send.
  if (to.length === 0) return null
  const payload = {
    ...options,
    to,
    ...(options.cc === undefined ? {} : { cc: promoted ? [] : cc }),
    ...(options.bcc === undefined ? {} : { bcc }),
  } as CreateEmailOptions
  return await post(payload, send)
}

interface SendOptions {
  timeoutMs?: number
  idempotencyKey?: string
  about?: Record<string, unknown>
}

async function post(
  payload: CreateEmailOptions,
  { timeoutMs, idempotencyKey, about }: SendOptions,
): Promise<CreateEmailResponseSuccess | null> {
  const signal = timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs)
  const { data, error } = await mailer.emails.send(payload, { signal, idempotencyKey })
  if (!error) return data

  if (idempotencyKey && error.name === 'invalid_idempotent_request') {
    // The first one most likely went out. Resend does not say what it does with a key whose first request failed, so
    // the message may also be lost: an error, for someone to look.
    logger.error('E-mail not sent: its key was already used for other content', {
      ...about,
      idempotencyKey,
      reason: error.message,
    })
    return null
  }
  // The SDK reports an aborted request as any other failed one: say what happened.
  if (signal?.aborted) throw new Error(`The mail provider did not answer within ${timeoutMs} ms`)
  // ErrorResponse carries `message` in practice, but it is typed loosely
  // enough that a bare `name` can arrive — fall back so the throw is never
  // an empty string.
  throw new Error(error.message ?? error.name ?? 'Resend rejected the send')
}

// The demo congregation's people live at demo.unitae.app and its visiting speakers at example.org: invented
// addresses, which would bounce and still cost sending quota. The example domains are reserved for documentation (RFC
// 2606) and never deliver anyway.
const INVENTED_DOMAINS = ['demo.unitae.app', 'example.org', 'example.com', 'example.net']
const NAMED_ADDRESS = /<([^>]+)>/

function deliverable(recipients: string | string[]): string[] {
  return (Array.isArray(recipients) ? recipients : [recipients]).filter(recipient => {
    // « Marc Dupont <marc@…> » as well as « marc@… ».
    const address = recipient.match(NAMED_ADDRESS)?.[1] ?? recipient
    const domain = address
      .slice(address.lastIndexOf('@') + 1)
      .trim()
      .toLowerCase()
    return !INVENTED_DOMAINS.includes(domain)
  })
}
