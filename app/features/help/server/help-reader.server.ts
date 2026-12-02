import type { HelpReader } from '~/features/help/model/help-access'
import type { SanitizedAccount } from '~/shared/auth/sanitize-account.server'
import type { Permission } from '~/shared/types/permission'

/**
 * The reader the help checks articles against: the account's permissions, whether its record leads a group,
 * `answersForSchedule` (it answers for a schedule template or an event kind: answersForProgrammesOf) and
 * `answersForKind` (it answers for an event kind: responsibilitiesOf().kinds, the only way into the repetitions' article
 * besides a right). The caller reads both once per request.
 */
export function helpReaderFor(
  permissions: ReadonlySet<Permission>,
  account: SanitizedAccount,
  answersForSchedule: boolean,
  answersForKind: boolean,
): HelpReader {
  return {
    permissions,
    leadsGroup: account.member?.responsibleFor != null || account.member?.deputyFor != null,
    answersForSchedule,
    answersForKind,
  }
}
