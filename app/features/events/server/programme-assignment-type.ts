// Kept apart from the definitions: they import this module at load time, and the notification
// registry imports them through `events/index.server`, so a cycle here would read these as undefined.

// Central const so `AssignmentChangeType` (below) and the definitions stay in lock-step. Renaming a key here breaks any
// consumer that still references the old string — the whole point of centralising is that TypeScript enforces the drift
// check instead of relying on a runtime handshake.
export const PROGRAMME_ASSIGNMENT_TYPE = {
  assigned: 'programme.assignment.assigned',
  unassigned: 'programme.assignment.unassigned',
  moved: 'programme.assignment.moved',
  cancelled: 'programme.assignment.cancelled',
} as const

/** How long an assignment's notice waits, for a mistake to be put right before it leaves. */
export const ASSIGNMENT_DELAY_MINUTES = 30

/** A change to one assignment; the two others list several, told on their own (tellMoved, tellCancelled). */
export type AssignmentChangeType = Exclude<
  (typeof PROGRAMME_ASSIGNMENT_TYPE)[keyof typeof PROGRAMME_ASSIGNMENT_TYPE],
  typeof PROGRAMME_ASSIGNMENT_TYPE.moved | typeof PROGRAMME_ASSIGNMENT_TYPE.cancelled
>
