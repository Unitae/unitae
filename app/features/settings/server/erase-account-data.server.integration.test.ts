import { afterAll, describe, expect, it } from 'vitest'
import { filledAccount, inCongregation, leftBehind, NOTHING, owner } from './erase-account.test-fixture'
import { scrubAccount } from './erase-account-data.server'

// What an anonymised account leaves behind, read from the database itself: every table that names an account, and every
// column of the account. A new one fails here until somebody decides whether it is erased or kept.

/** Rows naming the account that go with it. */
const ERASED = [
  'CalendarFeedToken.userId',
  'EmailVerificationToken.userId',
  'InboxNotification.userId',
  'NotificationPreference.userId',
  'PasswordResetToken.userId',
  'PushDevice.userId',
  'UserRoleAssignment.userId',
  // The version stays, without its uploader.
  'BoardDocumentVersion.uploadedById',
]
/** Rows that keep pointing at the emptied account: they hold no identity of their own. */
const KEPT = [
  // The proof of consent, kept two years after withdrawal: its IP address goes, and it is withdrawn.
  'ConsentRecord.userId',
  'Absence.accountId',
  'Attendance.inPersonById',
  'Attendance.onlineById',
  'BoardDocumentView.userId',
  'BoardDynamicDocumentView.userId',
  'BuildingSync.startedById',
  'Event.createdById',
  'Workbook.uploadedById',
  '_viewedBy.B',
]
const COLUMNS_ERASED = [
  'firstname',
  'lastname',
  'email',
  'password',
  'active',
  'anonymizedAt',
  'twoFactorSecret',
  'twoFactorEnabledAt',
  'twoFactorLastStep',
  'sessionEpoch',
]
const COLUMNS_KEPT = [
  'id',
  'congregationId',
  'memberId',
  'emailVerifiedAt',
  'platformAdmin',
  'pushHidesDetails',
  'locale',
  'onboardingDismissedAt',
  'createdAt',
  'updatedAt',
]

afterAll(async () => {
  await owner.$disconnect()
})

describe('scrubAccount', () => {
  it('has decided for every table that names an account, and every column of it', async () => {
    const references = await owner.$queryRawUnsafe<{ ref: string }[]>(`
      SELECT DISTINCT c.conrelid::regclass::text AS tbl, replace(c.conrelid::regclass::text, '"', '') || '.' || a.attname AS ref
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.contype = 'f' AND c.confrelid = '"UserAccount"'::regclass AND a.attname <> 'congregationId'`)
    expect(references.map(row => row.ref).sort()).toEqual([...ERASED, ...KEPT].sort())
    const columns = await owner.$queryRawUnsafe<{ column_name: string }[]>(
      `SELECT column_name::text FROM information_schema.columns WHERE table_name = 'UserAccount' AND table_schema = 'public'`,
    )
    expect(columns.map(row => row.column_name).sort()).toEqual([...COLUMNS_ERASED, ...COLUMNS_KEPT].sort())
  })

  it('leaves no token, device, notice, role, address or second factor, and keeps the proof of consent', async () => {
    await inCongregation(async (tx, ids) => {
      const target = await filledAccount(tx, ids, { email: 'claire@erase.test', admin: true })
      const other = await filledAccount(tx, ids, { email: 'other@erase.test' })
      const before = await leftBehind(tx, other)

      await scrubAccount(tx, target, ids.congregationId, 0)

      expect(await leftBehind(tx, target)).toEqual(NOTHING)
      expect(await tx.consentRecord.count({ where: { userId: target } })).toBe(1)
      const account = await tx.userAccount.findUniqueOrThrow({ where: { id: target } })
      expect(account).toMatchObject({ active: false, password: '', twoFactorEnabledAt: null, twoFactorLastStep: null })
      expect(account.email).not.toContain('claire')
      // Another account is not touched.
      expect(await leftBehind(tx, other)).toEqual(before)
      expect(before).toMatchObject({ calendar: 1, devices: 1, addresses: 1, secrets: 1 })
    })
  })
})
