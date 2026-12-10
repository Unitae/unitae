import type JsZip from 'jszip'
import { syncRecurringKinds } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { EntityIdMap } from './data-transfer.type'
import { importAbsences } from './import-absences.server'
import { importAttendance } from './import-attendance.server'
import { importAudiences } from './import-audiences.server'
import { importDutyHolders } from './import-duty-holders.server'
import {
  importEventPartAllowedRoles,
  importEventParts,
  importEventServicePartAllowedRoles,
  importEventServiceParts,
} from './import-event-items.server'
import { importEventTemplates } from './import-event-templates.server'
import { importEvents, restoreContentMarks, settleImportedEventOrigins } from './import-events.server'
import { importEventFieldValues, importKindFields } from './import-kind-fields.server'
import { importKindScheduleTemplates } from './import-kind-schedule-templates.server'
import { importMeetingRooms } from './import-meeting-rooms.server'
import { importPartPresets } from './import-part-presets.server'
import { importRecurrenceRules } from './import-recurrence-rules.server'
import {
  dutyTemplatesBeforeRestore,
  importEventSchedules,
  importScheduleTemplates,
  settleImportedSchedules,
} from './import-schedules.server'
import {
  importTemplatePartAllowedRoles,
  importTemplateParts,
  importTemplateServicePartAllowedRoles,
  importTemplateServiceParts,
} from './import-template-items.server'
import { importTemplateResponsibles } from './import-template-responsibles.server'
import { importTemplateRooms } from './import-template-rooms.server'
import { importWorkbooks } from './import-workbooks.server'
import { hasNdjsonFile } from './ndjson-archive'

/**
 * The meeting steps of runImport, in their order: part presets, templates and their items and responsibles, events with
 * their absences, counts, schedules and items, then the schedules settled. `progress` is runImport's, called after
 * each step (IMPORT_TOTAL_STEPS counts them).
 */
export async function importMeetings(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
  progress: () => Promise<void>,
) {
  // Before the template and event parts: their presetId resolves through the map this fills.
  await importPartPresets(zip, db, idMap, congregationId)
  await progress()

  // Before any kind is restored: the settle step keeps the responsible of a duties schedule template the congregation had.
  const dutyTemplatesBefore = await dutyTemplatesBeforeRestore(zip, db, congregationId)
  const archivedRecurrence = await importEventTemplates(zip, db, idMap, congregationId)
  // Its questions (2.27): before the events' answers, which name them.
  await importKindFields(zip, db, idMap, congregationId)
  await progress()

  // Before the template items, which name them.
  await importScheduleTemplates(zip, db, idMap, congregationId)
  await progress()

  await importKindScheduleTemplates(zip, db, idMap, congregationId)
  await progress()

  await importTemplateParts(zip, db, idMap, congregationId)
  await progress()

  await importTemplatePartAllowedRoles(zip, db, idMap, congregationId)
  await progress()

  await importTemplateServiceParts(zip, db, idMap, congregationId)
  await progress()

  await importTemplateServicePartAllowedRoles(zip, db, idMap, congregationId)
  await progress()

  const responsibles = await importTemplateResponsibles(zip, idMap)
  await progress()

  const archivedStatuses = new Map<number, string>()
  const archivedMarks = new Map<number, Date | null>()
  const withoutOrigin = await importEvents(zip, db, idMap, congregationId, archivedStatuses, archivedMarks)
  // The archive's repetitions (2.34), once the seeded ones are gone, and each event's link to its occurrence.
  await importRecurrenceRules(zip, db, idMap, congregationId)
  // Who each kind, repetition and event is for (2.36), once they are all in.
  await importAudiences(zip, db, idMap, congregationId)
  await importAbsences(zip, db, idMap, congregationId)
  await importAttendance(zip, db, idMap, congregationId)
  await importWorkbooks(zip, db, idMap, congregationId)
  await importEventFieldValues(zip, db, idMap, congregationId)
  await progress()

  // Before the event items, which name them.
  await importEventSchedules(zip, db, idMap, congregationId)
  await progress()

  await importEventParts(zip, db, idMap, congregationId, archivedStatuses)
  await progress()

  await importEventPartAllowedRoles(zip, db, idMap, congregationId)
  await progress()

  await importEventServiceParts(zip, db, idMap, congregationId, archivedStatuses)
  // Once template and meeting services are in: their group or text holders (2.33).
  await importDutyHolders(zip, db, idMap, congregationId)
  await settleImportedEventOrigins(db, withoutOrigin, congregationId)
  await progress()

  await importEventServicePartAllowedRoles(zip, db, idMap, congregationId)
  await progress()

  // Last: an archive without schedule templates gives its responsibles to the ones the restore made.
  await settleImportedSchedules(zip, db, congregationId, responsibles, dutyTemplatesBefore)
  // Once every template part is in its schedule template; an older archive's copies merge, their meeting parts too.
  await importTemplateRooms(zip, db, idMap, congregationId)
  // Then each meeting's rooms and its parts' rows (2.24).
  await importMeetingRooms(zip, db, idMap, congregationId)
  // Each recurring kind kept in step with its repetition, creating no event: a 2.33 or older archive carries none, so
  // each gets its own from its first restored event and its events their occurrences; a 2.34 one's are already in, and
  // only an event the archive left unlinked is linked. In the congregation's own zone, which a restore keeps.
  const { timezone } = await db.congregation.findFirstOrThrow({
    where: { id: congregationId },
    select: { timezone: true },
  })
  // An archive with no repetitions at all (2.33 or older) gives each recurring kind its first one from what it said of
  // the kind, never from the kind's own columns; a 2.34 one's are in already.
  const older = !hasNdjsonFile(zip, 'recurrence-rules')
  await syncRecurringKinds(
    db,
    { congregationId, timeZone: timezone, now: new Date() },
    older ? archivedRecurrence : undefined,
  )
  // Last of all: every writer of the events' content has run, so the marks the archive gave stand (2.39).
  await restoreContentMarks(db, archivedMarks, congregationId)
  await progress()
}
