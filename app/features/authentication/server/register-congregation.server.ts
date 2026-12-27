import { randomBytes } from 'node:crypto'
import { extendRecurringEvents, seedDefaultTemplates } from '~/features/events/index.server'
import { seedBuiltInTerritoryKinds } from '~/features/territories/index.server'
import type { locales } from '~/i18n/paraglide/runtime'
import { hash } from '~/shared/auth/crypto.server'
import { syncBuiltInRoleAssignments } from '~/shared/domain/built-in-roles.server'
import { ConsentPurpose, recordConsentUnscoped } from '~/shared/domain/consent.server'
import { ensureAdminRole, seedCongregationDefaults, seedPermissions } from '~/shared/domain/setup.server'
import { createLogger } from '~/shared/infra/logger.server'

type Locale = (typeof locales)[number]

import { unscopedDb as db, withScope } from '~/shared/infra/db.server'

const logger = createLogger('register-congregation')

// A random suffix is always appended so the exact public subdomain cannot be
// predicted from the congregation name. This removes the tenant-enumeration
// oracle: a taken base name no longer produces a distinct error an attacker can
// observe.
async function generateUniqueSlug(baseSlug: string): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = `${baseSlug}-${randomBytes(4).toString('hex')}`
    const existing = await db.congregation.findUnique({ where: { slug: candidate } })
    if (!existing) return candidate
  }

  throw new Error('Unable to generate a unique congregation slug')
}

export async function registerCongregation(
  congregationName: string,
  congregationSlug: string,
  adminEmail: string,
  adminPassword: string,
  locale: Locale,
  // Whether the address counts as confirmed at once. Otherwise the account waits for a link, which the caller sends.
  { emailConfirmed }: { emailConfirmed: boolean },
) {
  const existingUser = await db.userAccount.findUnique({ where: { email: adminEmail.toLowerCase() } })
  if (existingUser) {
    return { error: 'email_taken' as const }
  }

  await seedPermissions(db)

  const hashedPassword = await hash(adminPassword)

  // Keep provisioning on the return-based error contract: slug exhaustion and a
  // concurrent unique-slug collision (P2002 on the @unique column) both surface
  // as a logged, graceful error instead of an unhandled 500 in the route.
  let congregation: Awaited<ReturnType<typeof db.congregation.create>>
  try {
    const slug = await generateUniqueSlug(congregationSlug)
    congregation = await db.congregation.create({
      data: {
        name: congregationName,
        slug,
        locale,
      },
    })
  } catch (error) {
    logger.error('Failed to provision congregation', { baseSlug: congregationSlug, error })
    return { error: 'provision_failed' as const }
  }

  let user: Awaited<ReturnType<typeof db.userAccount.create>>
  try {
    user = await db.userAccount.create({
      data: {
        email: adminEmail.toLowerCase(),
        password: hashedPassword,
        emailVerifiedAt: emailConfirmed ? new Date() : null,
        congregationId: congregation.id,
      },
    })
    await provisionDefaults(congregation.id, user.id, locale)
  } catch (error) {
    logger.error('Failed to provision congregation, removing it', { congregationId: congregation.id, error })
    await removeUnfinished(congregation.id)
    return { error: 'provision_failed' as const }
  }

  // The first two months of meetings, as the daily job will keep them. In a transaction of their own, after the
  // congregation is provisioned: if this fails, sign-up still succeeds and the daily job catches up.
  try {
    await withScope(congregation.id, scopedDb =>
      extendRecurringEvents(scopedDb, {
        congregationId: congregation.id,
        timeZone: congregation.timezone,
        now: new Date(),
      }),
    )
  } catch (error) {
    logger.error('Could not create the first recurring meetings', { congregationId: congregation.id, error })
  }

  // The first consent to the processing of data. Without it the app asks again at the first visit.
  try {
    await recordConsentUnscoped(user.id, congregation.id, ConsentPurpose.DataProcessing)
  } catch (error) {
    logger.error('Could not record the first consent', { congregationId: congregation.id, userId: user.id, error })
  }

  return { congregationSlug: congregation.slug, userId: user.id }
}

async function provisionDefaults(congregationId: number, userId: number, locale: Locale) {
  // Create default programme templates (including the system freeform
  // template) inside a scoped transaction so PostgreSQL RLS allows
  // the inserts. The admin role belongs here too: Role, RolePermission and
  // UserRoleAssignment are all RLS-scoped, unlike the direct grant this replaced.
  await withScope(congregationId, async scopedDb => {
    await seedCongregationDefaults(scopedDb, congregationId, locale, seedDefaultTemplates, seedBuiltInTerritoryKinds)

    const adminRoleId = await ensureAdminRole(scopedDb, congregationId)
    if (adminRoleId != null) {
      await scopedDb.userRoleAssignment.create({
        data: { userId: userId, roleId: adminRoleId, congregationId: congregationId },
      })
    }

    await syncBuiltInRoleAssignments(scopedDb, userId, congregationId, userId)
  })
}

/**
 * Removes a congregation whose creation stopped halfway: left behind, it would keep the address taken, for an admin
 * without any right. Its defaults are gone already, with the transaction that failed.
 */
async function removeUnfinished(congregationId: number) {
  try {
    await db.userAccount.deleteMany({ where: { congregationId } })
    await db.congregation.delete({ where: { id: congregationId } })
  } catch (error) {
    logger.error('Could not remove an unfinished congregation', { congregationId, error })
  }
}
