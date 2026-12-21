import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { AccountId } from '~/shared/types/branded'

// Accounts holding one row of everything an account can hold, for the tests of their erasure.

export const owner = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 1, connectionTimeoutMillis: 5000 }),
})

class Rollback extends Error {}

export interface Ids {
  congregationId: number
  adminRoleId: number
}

/** Runs in a congregation of its own, rolled back. */
export async function inCongregation(run: (tx: TransactionClient, ids: Ids) => Promise<void>): Promise<void> {
  try {
    await owner.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `erase-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const permission = await tx.permission.findFirstOrThrow({ where: { key: 'can-do-anything' } })
        const role = await tx.role.create({ data: { key: 'admin', isBuiltIn: true, congregationId } })
        await tx.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id, congregationId } })
        await run(tx, { congregationId, adminRoleId: role.id })
        throw new Rollback()
      },
      { timeout: 60_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

/** An account holding one row of everything it can hold, linked to a record or not. */
export async function filledAccount(
  tx: TransactionClient,
  { congregationId, adminRoleId }: Ids,
  options: { email: string; admin?: boolean; recordAnonymized?: boolean; anonymized?: boolean },
): Promise<AccountId> {
  const member = await tx.member.create({
    data: {
      firstname: 'Claire',
      lastname: 'TEST',
      congregationId,
      leftAt: new Date('2020-01-01T00:00:00Z'),
      anonymizedAt: options.recordAnonymized ? new Date('2020-08-01T00:00:00Z') : null,
    },
  })
  const { id: userId } = await tx.userAccount.create({
    data: {
      email: options.email,
      password: 'hashed',
      active: true,
      twoFactorSecret: 'cipher',
      twoFactorEnabledAt: new Date(),
      twoFactorLastStep: 7,
      memberId: member.id,
      anonymizedAt: options.anonymized ? new Date() : null,
      congregationId,
    },
  })
  const expiresAt = new Date('2099-01-01T00:00:00Z')
  const row = { userId, congregationId }
  await tx.calendarFeedToken.create({ data: { userId, token: `cal-${options.email}` } })
  await tx.emailVerificationToken.create({ data: { userId, token: `verify-${options.email}`, expiresAt } })
  await tx.passwordResetToken.create({ data: { userId, token: `reset-${options.email}`, expiresAt } })
  await tx.inboxNotification.create({ data: { ...row, type: 'test', payloads: [{ name: 'Claire' }], source: 'job:1' } })
  await tx.notificationPreference.create({ data: { ...row, notificationType: 'test' } })
  await tx.pushDevice.create({
    data: {
      ...row,
      endpoint: `https://push.example/${options.email}`,
      endpointHash: options.email,
      p256dh: 'key',
      auth: 'auth',
      browser: 'chrome',
      os: 'macos',
      vapidKey: 'vapid',
    },
  })
  await tx.consentRecord.create({
    data: { ...row, purpose: 'DATA_PROCESSING', consentVersion: '1.0', ipAddress: '203.0.113.7' },
  })
  if (options.admin) await tx.userRoleAssignment.create({ data: { ...row, roleId: adminRoleId } })
  return userId as AccountId
}

/** What is still held for an account. */
export async function leftBehind(tx: TransactionClient, userId: number) {
  const where = { userId }
  return {
    calendar: await tx.calendarFeedToken.count({ where }),
    verification: await tx.emailVerificationToken.count({ where }),
    reset: await tx.passwordResetToken.count({ where }),
    inbox: await tx.inboxNotification.count({ where }),
    preferences: await tx.notificationPreference.count({ where }),
    devices: await tx.pushDevice.count({ where }),
    roles: await tx.userRoleAssignment.count({ where }),
    addresses: await tx.consentRecord.count({ where: { userId, ipAddress: { not: null } } }),
    consentsOpen: await tx.consentRecord.count({ where: { userId, withdrawnAt: null } }),
    secrets: await tx.userAccount.count({ where: { id: userId, twoFactorSecret: { not: null } } }),
  }
}
/** An erased account's. */
export const NOTHING = {
  calendar: 0,
  verification: 0,
  reset: 0,
  inbox: 0,
  preferences: 0,
  devices: 0,
  roles: 0,
  addresses: 0,
  consentsOpen: 0,
  secrets: 0,
}
