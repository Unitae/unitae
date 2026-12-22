import { unscopedDb as db } from '~/shared/infra/db.server'

// Revoke every session currently issued for an account by bumping its epoch. The next
// request carrying an older epoch is rejected in verifySession. Used by admin invalidation
// to kick an active attacker immediately, before the legitimate user completes a reset.
// A pending verification link opens a session, so it goes too.
export async function revokeAccountSessions(userId: number) {
  await db.$transaction([
    db.userAccount.update({
      where: { id: userId },
      data: { sessionEpoch: { increment: 1 } },
    }),
    db.emailVerificationToken.deleteMany({ where: { userId } }),
  ])
}

// End every session of an account on behalf of one of its sessions (logout). Only a session that
// is still current may do it: its epoch must match, and the account must be active and not
// anonymized, the same conditions the session check applies. A stale or revoked cookie therefore
// cannot sign the real user out. One conditional update, so a concurrent bump cannot be lost.
// Returns whether the sessions were ended. Unlike revokeAccountSessions, it leaves a pending
// verification link in place: people log out of the "check your mail" page, then open the link.
export async function endCurrentSessions(userId: number, sessionEpoch: number): Promise<boolean> {
  const { count } = await db.userAccount.updateMany({
    where: { id: userId, sessionEpoch, active: true, anonymizedAt: null },
    data: { sessionEpoch: { increment: 1 } },
  })
  return count === 1
}
