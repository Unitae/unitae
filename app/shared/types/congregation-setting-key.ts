export enum CongregationSettingKey {
  PermanentAuxiliaryPioneerProfileActivated = 'auxiliary-pioneer-profile-active',
  BreachedPasswordCheckScope = 'breached-password-check-scope',
  // « Notre liste »: the key of the organigram role whose members may go on the list we send to other congregations,
  // and of the role whose holder is our public talk coordinator (printed at its head, replies go to him).
  ExternalSpeakersCandidatesRole = 'external-speakers-candidates-role',
  ExternalSpeakersResponsibleRole = 'external-speakers-responsible-role',
  // « Afficher l’assistance sur le programme »: last week's attendance, total only, on the programme's week under way.
  // Off (unset) by default.
  ProgrammeShowsAttendance = 'programme-shows-attendance',
  // The custom part types mapped to the workbook's slots, as JSON, each by its key: `{ "gems": "<custom type key>" }`
  // (workbook/model/workbook-proposal).
  WorkbookSlotChoices = 'workbook.slot-choices',
}

// Scope of the optional HaveIBeenPwned breached-password check. `off` (or unset)
// disables it; `responsibilities` limits it to appointed men and accounts with
// management access; `everyone` applies it to all accounts.
export const BREACHED_PASSWORD_CHECK_SCOPES = ['off', 'responsibilities', 'everyone'] as const
export type BreachedPasswordCheckScope = (typeof BREACHED_PASSWORD_CHECK_SCOPES)[number]

// Narrow a raw Setting value (String column, also writable by the control plane
// / migrations / manual edits) into the typed union. Unknown/legacy values fall
// back to the fail-closed default `off`. Returns whether the raw value was a
// recognized scope so callers can log drift.
export function parseBreachedPasswordCheckScope(value: string | null | undefined): {
  scope: BreachedPasswordCheckScope
  recognized: boolean
} {
  const recognized = value != null && (BREACHED_PASSWORD_CHECK_SCOPES as readonly string[]).includes(value)
  return { scope: recognized ? (value as BreachedPasswordCheckScope) : 'off', recognized }
}
