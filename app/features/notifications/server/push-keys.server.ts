import { generateVAPIDKeys } from 'web-push'
import { decryptSecret, encryptSecret } from '~/features/authentication/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/** The instance's Web Push keys: the public one browsers subscribe with, the private one that signs each push. */
export interface PushKeys {
  publicKey: string
  privateKey: string
}

const KEY_NAME = 'vapid'

let cached: Promise<PushKeys> | null = null

/**
 * The instance's push keys: those of the environment when it gives both (`UNITAE_PUSH_PUBLIC_KEY`,
 * `UNITAE_PUSH_PRIVATE_KEY`), else those the database keeps, made the first time they are asked for. Two processes
 * asking at once make them once: the second finds the first's.
 */
export function pushKeys(db: TransactionClient): Promise<PushKeys> {
  const publicKey = process.env.UNITAE_PUSH_PUBLIC_KEY
  const privateKey = process.env.UNITAE_PUSH_PRIVATE_KEY
  if (publicKey && privateKey) return Promise.resolve({ publicKey, privateKey })
  cached ??= storedKeys(db).catch(error => {
    cached = null
    throw error
  })
  return cached
}

/** Forgets the keys read, as a new process would. For tests. */
export function forgetPushKeys(): void {
  cached = null
}

async function storedKeys(db: TransactionClient): Promise<PushKeys> {
  const made = generateVAPIDKeys()
  // Kept when a row is there already: then the row's keys are the instance's, whoever made them.
  await db.pushKey.createMany({
    data: [{ name: KEY_NAME, publicKey: made.publicKey, privateKey: encryptSecret(made.privateKey) }],
    skipDuplicates: true,
  })
  const row = await db.pushKey.findUniqueOrThrow({ where: { name: KEY_NAME } })
  return { publicKey: row.publicKey, privateKey: decryptSecret(row.privateKey) }
}
