import { generateVAPIDKeys } from 'web-push'
import { decryptSecret, encryptSecret } from '~/features/authentication/index.server'
import { type TransactionClient, unscopedDb } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'

const logger = createLogger('notification-push')

/** The instance's Web Push keys: the public one browsers subscribe with, the private one that signs each push. */
export interface PushKeys {
  publicKey: string
  privateKey: string
}

const KEY_NAME = 'vapid'

/** The stored private key no longer decrypts: kept as the process's answer, said once. */
export class PushKeysUnreadable extends Error {}

let cached: Promise<PushKeys> | null = null

/**
 * The instance's push keys: those of the environment when it gives both (`UNITAE_PUSH_PUBLIC_KEY`,
 * `UNITAE_PUSH_PRIVATE_KEY`), else those the database keeps, made the first time they are asked for. Two processes
 * asking at once make them once: the second finds the first's. Read outside any request's transaction (`db` is for
 * tests), so a request rolled back never leaves this process with keys nobody stored.
 *
 * Throws when the stored private key cannot be decrypted (the session secret it was encrypted with is no longer listed
 * in `UNITAE_SESSION_SECRET`): push is then off until the row is deleted, which makes new keys and has every browser
 * subscribe again. Said once per process, the failure kept.
 */
export function pushKeys(db: TransactionClient = unscopedDb): Promise<PushKeys> {
  const publicKey = process.env.UNITAE_PUSH_PUBLIC_KEY
  const privateKey = process.env.UNITAE_PUSH_PRIVATE_KEY
  if (publicKey && privateKey) return Promise.resolve({ publicKey, privateKey })
  if (publicKey || privateKey) warnHalfConfigured()
  cached ??= storedKeys(db).catch(error => {
    if (error instanceof PushKeysUnreadable) {
      logger.error('Push private key cannot be decrypted with the current session secrets: push is off', { error })
    } else {
      // A passing failure (the database): asked again next time.
      cached = null
      logger.error('Push keys unavailable', { error })
    }
    throw error
  })
  return cached
}

/** Forgets the keys read, as a new process would. For tests. */
export function forgetPushKeys(): void {
  cached = null
  warned = false
}

let warned = false
function warnHalfConfigured(): void {
  if (warned) return
  warned = true
  logger.warn('Only one of UNITAE_PUSH_PUBLIC_KEY and UNITAE_PUSH_PRIVATE_KEY is set: the stored keys are used')
}

async function storedKeys(db: TransactionClient): Promise<PushKeys> {
  const made = generateVAPIDKeys()
  // Kept when a row is there already: then the row's keys are the instance's, whoever made them.
  await db.pushKey.createMany({
    data: [{ name: KEY_NAME, publicKey: made.publicKey, privateKey: encryptSecret(made.privateKey) }],
    skipDuplicates: true,
  })
  const row = await db.pushKey.findUniqueOrThrow({ where: { name: KEY_NAME } })
  try {
    return { publicKey: row.publicKey, privateKey: decryptSecret(row.privateKey) }
  } catch (error) {
    throw new PushKeysUnreadable('Push private key unreadable', { cause: error })
  }
}
