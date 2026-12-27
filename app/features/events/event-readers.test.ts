import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// Every file that reads events, or what hangs off one, takes the audience rule (seenBy, visibleTo) or is
// named here with why it need not: an event that is not for a reader reaches them through no screen, sheet, feed, e-mail
// or response. A new read of events fails until it is decided; so does one listed here that no longer needs to be.
// What it cannot see is a read through another table's relation (an include, a _count): audience-readers.integration.test.ts
// asks the readers themselves.

const ROOT = join(import.meta.dirname, '../..')

/** A writer's own read, after the rights on the event it writes: nothing of it reaches anybody else. */
const WRITES = 'a writer’s own read'
/** Under an event's address: eventGate refuses a reader it is not for before any loader or action. */
const ADDRESS = 'behind eventGate'
/** Given the events a reader was already shown, or an assignee's own. */
const FILTERED_BEFORE = 'the events were filtered before'
/** For a kind's responsible or « Gérer les programmes », who see every event of it. */
const KIND = 'for who answers for the kind'
/** The schedules a role answers for: its holder sees their events. */
const SCHEDULE = 'for who answers for the schedule'
/** The reader's own published assignments, or their group's: they see the event. */
const OWN = 'the reader’s own assignments'
/** Notices to who is assigned, and to a group's leaders. */
const TOLD = 'for who is assigned'
/** Counts and rhythms for who manages the types: no event of theirs. */
const SETTINGS = 'counts for who manages the types'
/** The congregation's archive and an account's own data, by their own rights. */
const ARCHIVE = 'an archive'
const WITHOUT: Record<string, string> = {
  'app/features/dashboard/server/get-imminent-assignments.server.ts': OWN,
  'app/features/dashboard/server/get-open-parts.server.ts': SCHEDULE,
  'app/features/dashboard/server/get-responsible-conflicts.server.ts': SCHEDULE,
  'app/features/dashboard/server/get-upcoming-assignments.server.ts': OWN,
  'app/features/display-board/server/event-link.server.ts': FILTERED_BEFORE,
  'app/features/display-board/server/programme-schedules.server.ts': FILTERED_BEFORE,
  'app/features/display-board/server/rehome-schedule-choice.server.ts': SETTINGS,
  'app/features/events/routes/programs/events/assign-service.tsx': ADDRESS,
  'app/features/events/routes/programs/events/remove-assignment.tsx': ADDRESS,
  'app/features/attendance/server/attendance-meetings.server.ts': WRITES,
  'app/features/attendance/server/attendance.aggregate.ts': WRITES,
  'app/features/events/server/bulk-publish-preview.queries.ts': FILTERED_BEFORE,
  'app/features/events/server/assignment-reminders.server.ts': TOLD,
  'app/features/events/server/cancelled-assignments.queries.ts': TOLD,
  'app/features/events/server/change-repetition.server.ts': KIND,
  'app/features/events/server/create-meeting-programme.server.ts': WRITES,
  'app/features/events/server/delete-events.server.ts': WRITES,
  'app/features/events/server/delete-schedule-template.server.ts': WRITES,
  'app/features/events/server/delete-template.server.ts': WRITES,
  'app/features/events/server/duplicate-template.server.ts': WRITES,
  'app/features/events/server/duty-holder-kinds.server.ts': WRITES,
  'app/features/events/server/end-repetition.server.ts': KIND,
  'app/features/events/server/event-audience.queries.ts': WRITES,
  'app/features/events/server/event-audience.server.ts': WRITES,
  'app/features/events/server/event-field-values.server.ts': WRITES,
  'app/features/events/server/event-kind-change.server.ts': ADDRESS,
  'app/features/events/server/event-page.queries.ts': ADDRESS,
  'app/features/events/server/event-rights-reads.queries.ts': ADDRESS,
  'app/features/events/server/event-own-values.queries.ts': ADDRESS,
  'app/features/events/server/event-own-values.server.ts': WRITES,
  'app/features/events/server/event-part-assignments.server.ts': ADDRESS,
  'app/features/events/server/event-part-rooms.queries.ts': ADDRESS,
  'app/features/events/server/event-parts.server.ts': WRITES,
  'app/features/events/server/event-programme.queries.ts': ADDRESS,
  'app/features/events/server/event-publishing.server.ts': ADDRESS,
  'app/features/events/server/event-record.server.ts': WRITES,
  'app/features/events/server/event-service-assignments.server.ts': ADDRESS,
  'app/features/events/server/event-service-parts.server.ts': WRITES,
  'app/features/events/server/events-auth.server.ts': ADDRESS,
  'app/features/speakers/server/external-speakers.server.ts': WRITES,
  'app/features/events/server/give-kind-schedules.server.ts': WRITES,
  'app/features/events/server/in-form-schedules.queries.ts': ADDRESS,
  'app/features/events/server/kind-deletion.queries.ts': SETTINGS,
  'app/features/events/server/kind-fields.queries.ts': ADDRESS,
  'app/features/events/server/kind-fields.server.ts': WRITES,
  'app/features/events/server/kind-habit.queries.ts': SETTINGS,
  'app/features/events/server/list-user-conflicts-in-range.server.ts': OWN,
  'app/features/events/server/list-user-same-event-assignments.server.ts': ADDRESS,
  'app/features/events/server/meeting-part-rooms.server.ts': WRITES,
  'app/features/events/server/meeting-rooms.server.ts': WRITES,
  'app/features/events/server/notify-assignment.server.ts': TOLD,
  'app/features/events/server/pending-notices.server.ts': TOLD,
  'app/features/events/server/personal-assignments.server.ts': OWN,
  'app/features/events/server/programme-creation.server.ts': KIND,
  'app/features/events/server/programme-event.queries.ts': ADDRESS,
  'app/features/events/server/published-assignments.queries.ts': TOLD,
  'app/features/events/server/reanchor-meetings.server.ts': WRITES,
  'app/features/events/server/recurrence-rules.server.ts': WRITES,
  'app/features/events/server/recurring-events.server.ts': WRITES,
  'app/features/events/server/refresh-conflict-flags.server.ts': WRITES,
  'app/features/events/server/reorder-services.server.ts': WRITES,
  'app/features/events/server/repetition-change-counts.queries.ts': KIND,
  'app/features/events/server/repetition-end.queries.ts': KIND,
  'app/features/events/server/repetition-events.queries.ts': KIND,
  'app/features/events/server/repetition-form.queries.ts': KIND,
  'app/features/events/server/repetition-notices.server.ts': TOLD,
  'app/features/events/server/repetitions.queries.ts': KIND,
  'app/features/events/server/resolve-external-speaker-cadence.server.ts': ADDRESS,
  'app/features/events/server/resolve-publisher-cadence.server.ts': ADDRESS,
  'app/features/events/server/rule-swaps.server.ts': WRITES,
  'app/features/events/server/rule-values-changes.server.ts': KIND,
  'app/features/events/server/rule-values.server.ts': WRITES,
  'app/features/events/server/schedule-add.server.ts': ADDRESS,
  'app/features/events/server/schedule-changes.server.ts': WRITES,
  'app/features/events/server/schedule-facts.server.ts': ADDRESS,
  'app/features/events/server/schedule-rights.server.ts': ADDRESS,
  'app/features/events/server/schedule-status.server.ts': WRITES,
  'app/features/events/server/schedules.server.ts': WRITES,
  'app/features/events/server/service-assignee.server.ts': WRITES,
  // The workbook's read of a programme, for « Modifier le planning » (its loader and apply, behind the editor's gate).
  'app/features/workbook/server/workbook-programme.queries.ts': ADDRESS,
  'app/features/settings/server/export-audiences.server.ts': ARCHIVE,
  'app/features/settings/server/export-congregation-events.server.ts': ARCHIVE,
  'app/features/settings/server/export-congregation-meetings.server.ts': ARCHIVE,
  'app/features/settings/server/import-meeting-rooms.server.ts': ARCHIVE,
  'app/features/settings/server/template-page.queries.ts': SETTINGS,
  'app/shared/domain/export-account-data.server.ts': ARCHIVE,
}

/**
 * The files that take the rule, with how many reads of events each makes: one added to a file that already takes it fails
 * until it is decided too. Some of a file's may need none (the attendance pages, the reader's own assignments).
 */
const WITH: Record<string, number> = {
  'app/features/dashboard/server/dashboard.server.ts': 5,
  'app/features/display-board/server/dynamic-documents-programme.server.ts': 2,
  'app/features/display-board/server/dynamic-documents-versions.server.ts': 6,
  'app/features/display-board/server/dynamic-documents.server.ts': 1,
  'app/features/display-board/server/week-agenda-document.server.ts': 7,
  'app/features/display-board/server/events-list-document.server.ts': 5,
  'app/features/display-board/server/table-document.server.ts': 6,
  'app/features/display-board/server/programme-schedule-choices.queries.ts': 2,
  'app/features/attendance/server/attendance.queries.ts': 6,
  'app/features/events/server/audience-feed.queries.ts': 1,
  'app/features/absences/server/days-off.queries.ts': 2,
  'app/features/events/server/event-visibility.server.ts': 2,
  'app/features/events/server/student-slips.server.ts': 1,
  'app/features/speakers/server/external-speakers.queries.ts': 2,
  'app/features/events/server/list-external-speaker-cadence.server.ts': 3,
  'app/features/events/server/list-user-cadence.server.ts': 3,
  'app/features/events/server/list-user-service-cadence.server.ts': 3,
  'app/features/events/server/member-engagement.queries.ts': 4,
  'app/features/events/server/programme-list.queries.ts': 5,
  'app/features/events/server/slot-candidate-facts.server.ts': 6,
}

const READS =
  /\b(?:db|tx|unscopedDb|scoped)\.(?:event|item|itemRoom|schedule|eventFieldValue|attendance|recurrenceRule)\.(?:find\w+|count|aggregate|groupBy)\(/g
const SOURCE = /\.tsx?$/
const TESTS = /\.test[.-]/
// shownOnSchedules is seenBy with published schedules: a read through it takes the audience rule, and is counted as such.
const RULE = /\b(?:seenBy|shownOnSchedules|visibleTo)\(/

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return ['database', 'tests', 'paraglide'].includes(entry.name) ? [] : sources(path)
    return SOURCE.test(entry.name) && !TESTS.test(entry.name) ? [path] : []
  })
}

const readers = sources(ROOT)
  .map(path => ({ file: join('app', relative(ROOT, path)), source: readFileSync(path, 'utf8') }))
  .filter(({ source }) => source.search(READS) >= 0)

describe('the files that read events', () => {
  it('finds them', () => {
    expect(readers.length).toBeGreaterThan(80)
  })

  it('each take the audience rule, or are named with why they need not', () => {
    const undecided = readers.filter(({ file, source }) => !RULE.test(source) && WITHOUT[file] == null)
    expect(undecided.map(({ file }) => file)).toEqual([])
  })

  it('take it in each of their reads, or as many as were decided', () => {
    const taking = readers.filter(({ source }) => RULE.test(source))
    expect(Object.fromEntries(taking.map(({ file, source }) => [file, source.match(READS)?.length ?? 0]))).toEqual(WITH)
  })

  it('names none that takes the rule, or reads no event any more', () => {
    const named = new Set(readers.filter(({ source }) => !RULE.test(source)).map(({ file }) => file))
    expect(Object.keys(WITHOUT).filter(file => !named.has(file))).toEqual([])
  })
})
