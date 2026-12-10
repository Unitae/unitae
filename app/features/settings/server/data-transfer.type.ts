export const ARCHIVE_VERSION = '2.47'

// Older archive versions an import will still accept. v1.0 archives miss every
// post-shipping feature table (custom roles, allowed-roles, external speakers,
// card overlays, perimeter, board section visibility) — the import path warns
// and proceeds. v1.0 archives created before PR #152 also use the legacy
// `congregation-user-roles.ndjson` filename; the import handles that fallback.
// v2.0 splits `users.ndjson` into `members.ndjson` + `user-accounts.ndjson`
// and adds `member-role-assignments.ndjson`. v2.1 renames the domain models
// from `Programme*` to `Event*` / `Template*`; the AuditLog importer rewrites
// pre-2.1 `entityType` strings on the fly. v2.2 adds `emergency-contacts.ndjson`
// plus the two `Member` emergency flags (which ride along in `members.ndjson`);
// pre-2.2 archives import fine with the emergency table left empty. v2.3 adds
// `pioneer-goals.ndjson` (per-service-year hour overrides); pre-2.3 archives
// import fine with no overrides, so pioneers fall back to the built-in default
// rates. v2.4 adds `pioneer-enrolments.ndjson`; pre-2.4 archives have no
// enrolments, so the import backfills them from the activity history as a
// post-import step. v2.5 adds `part-presets.ndjson` and
// `part-preset-allowed-roles.ndjson`, and carries `presetId` on the four
// programme part tables; pre-2.5 archives simply import with every part
// unlinked, which is the same state a congregation is in before the backfill
// script runs, so nothing downstream needs to special-case it. v2.6 drops
// `part-preset-allowed-roles.ndjson` — eligibility lives on the parts, whose
// own rows import through the part importers — and merges the three seeded
// midweek talk kinds into 'midweek-talk'; the preset importer folds v2.5
// archives accordingly and discards their preset-level eligibility with a log
// line. v2.7 moves a template's responsible from a UserAccount to a Role, so
// `programme-template-responsibles.ndjson` carries `roleId` instead of `userId`;
// pre-2.7 rows are skipped on import with a log line rather than guessed at,
// because no mapping from a person back to "the role they meant" is safe.
// v2.8 adds `scope` to `programme-template-responsibles.ndjson`, so a template
// can name a second role responsible for its service parts alone; pre-2.8 rows
// have no scope and import as 'programme', the whole-event delegation they
// already were.
// v2.9 adds `appearance` to `board-dynamic-document-settings.ndjson`: the
// document's typeface, accent and layout. Pre-2.9 rows have none and import with
// the defaults, which is how those documents already looked.
// v2.10 adds `locale` to `user-accounts.ndjson`: the interface language an account
// chose for itself. Pre-2.10 rows have none: new accounts follow the congregation's
// language, and accounts that already exist keep theirs.
// v2.11 adds `arrivedAt` and `lastPastoralVisitAt` to `members.ndjson`: when the person
// arrived in the congregation and their last pastoral visit. Pre-2.11 rows have neither,
// which is how members recorded before these dates already were.
// v2.12 moves the roles given by hand from logins onto records: `member-role-assignments.ndjson`
// carries them with their `kind`, and only accounts without a record (and `admin`) keep rows in
// `user-role-assignments.ndjson`. Pre-2.12 archives carry every given role on the login; the
// importer hands a linked login's roles to its record, by the same rule as the migration.
// v2.13 makes the congregations whose list of speakers we receive records: `speaker-congregations.ndjson`
// (name, the two contacts, the date of the latest list — not its PDF), and `external-speakers.ndjson` gains
// `speakerCongregationId`, `phone2`, `email2`, `talks` and `anonymizedAt`. Pre-2.13 speakers carry only the free-text
// `congregationName`; the importer builds one congregation per spelling, by the same rule as the migration.
// v2.14 adds « Notre liste », the speakers we send: `our-speakers.ndjson` (each brother's entry, keyed to his record),
// and `speaker-congregations.ndjson` gains `ourListSentAt`, `ourListSentManually` and `ourListSentDigest`. Pre-2.14 archives import with no
// entry and every congregation never sent to, which is where a congregation starts.
// v2.15 adds meeting attendance: `attendance.ndjson` (each meeting's two counts and who entered them, keyed to its
// event), and `programme-templates.ndjson` gains `attendanceKind`. Pre-2.15 archives import with no counts; an existing
// template keeps its kind and a new one gets the default of its key, by the same rule as the migration.
// v2.16 carries what a restore lost: `events.ndjson` gains `status` (`released` or `draft`; an unknown one imports as a
// draft), `programme-templates.ndjson` gains `startTime` and `endTime`, and `board-dynamic-document-settings.ndjson`
// gains `dynamicConfig` (which templates a programme document shows, read through the imported templates). Every board
// document is now created rather than matched on its type and ref, which folded the programme documents into one.
// Pre-2.16 events import as drafts and documents have no configuration, as before; a type's hours are not restored
// since the kind's own weekday and hours were dropped, a recurrence rebuilt from such an archive taking the seed's for a seeded meeting, 19:00–21:00 otherwise.
// v2.17 gives services an order: `programme-template-service-roles.ndjson` and
// `programme-service-role-assignments.ndjson` gain `order`. Pre-2.17 services are numbered by their id in the archive
// (the order they were created in, the migration's rule), each template and each event from 0 in steps of 5.
// v2.18 carries who created each event: `events.ndjson` gains `origin` (`job`, `manual` or `import`). A pre-2.18
// event without an author and with nothing on it comes back as the job's, by the migration's rule; any other as
// `import`, and so does one whose origin this version does not know.
// v2.19 carries the absences themselves: `absences.ndjson` (dates, note, `memberId` — the person's record, when there
// is one — `accountId` — who declared it, the owner when there is no record — the day-off event it was copied from,
// `createdAt`). A restore takes the absences from it, keeping one whose account or event did not come as long as its
// person did; a day-off the file does not cover still gets its absence from its author. Pre-2.19 archives have no such
// file: each absence comes back from its day-off event, owned by its author's record when the account has one. Since the
// day-off events and their template were dropped, a restore brings neither back from an older archive: it tells a
// day-off by the archive's own template key and restores its absence only.
// v2.20 drops `legacyEventId` from `absences.ndjson`: no day-off event is left for it to name. A 2.19 archive still
// carries it, and a restore reads it to know which of that archive's day-offs the absences file covers.
// v2.21 carries the schedules: `schedule-templates.ndjson` (each one's name or catalogue key, kind and responsible
// role), `kind-schedule-templates.ndjson` (which ones each template suggests, in order) and `schedules.ndjson`
// (each event's, with its own status); the four item files name theirs (`scheduleTemplateId`, `scheduleId`). A 2.20 or
// older archive carries none, and a restore gives them by the add_schedules migration's rule.
// v2.22 carries a programme template's rooms: `schedule-template-rooms.ndjson` (each one's name, the main room's `key`,
// order and schedule template) and `programme-template-part-rooms.ndjson` (the rooms each template part is held in);
// template parts no longer carry a room in `track`. A 2.21 or older archive brings a part in several rooms as one copy
// per room: a restore makes them one part held in their rooms, the template_rooms migration's rule.
// v2.23: a template part or service may belong to no kind (`templateId` null), the item of a schedule template no kind
// uses; it imports under its schedule template. Older archives have none.
// v2.24 carries a meeting's rooms: `schedule-rooms.ndjson` (each programme's rooms, the main room's
// `key`, name and order) and `programme-part-rooms.ndjson` (each part's room rows with their people and conflict). A
// part held in several rooms is also written into `programme-part-assignments.ndjson` as one copy per room (the shape
// older versions read, so a restore by one loses nobody): its other rooms' copies carry a negative id, the row's
// negated, which a 2.24 restore skips. A 2.23 or older archive restores as before.
// v2.25: a programme document's `dynamicConfig` may be saved in the schedule-choice shape, `{ kinds: [{ kindId, scheduleTemplateIds,
// scheduleNames, scheduleKeys }] }` (its types, each with its schedules chosen by template or, made without one, by
// name, or by key when unnamed); a restore re-points the types and schedule templates and keeps names and keys, as it
// does an older configuration's types and now its `dutyTemplates` (which kept the source's ids before). A 2.24 or older
// archive restores as before, those `dutyTemplates` re-pointed.
// v2.26: `programme-templates.ndjson` gains `responsibleRoleId`, the type's own responsible, restored through
// the archive's roles by the rules Réglages sets it with: never on a built-in type; a role the congregation may not
// delegate is cleared (where Réglages refuses it new and keeps it stored); a role that did not come back leaves an
// existing type's as it is and gives a new one none. A 2.25
// or older archive leaves an existing type's responsible as it is, and a new type gets none.
// v2.27: `event-kind-fields.ndjson` (each type's questions: name, sort, options, order, whether documents show it)
// and `event-field-values.ndjson` (each event's answers, a person by member), re-pointed through the restored types,
// events and members; a question matches the type's own of the same name and sort. A 2.26 or older archive restores
// none.
// v2.30: `kind-schedule-templates.ndjson` gains `inForm`, whether a duties template's duties are filled in the event
// form; never on a programme template. 2.28 and 2.29 were never released. A 2.27 or older
// archive leaves a link as it is, and a new one out of the form.
// v2.32 (2.31 was held for the group and text assignees, and no archive was ever written at it):
// `programme-templates.ndjson` gains `wholeDays` and `durationDays`, a type's length: restored by Réglages'
// rules (a counted type comes back as one day; a weekly one as 7 days at most). `events.ndjson` gains `allDay`. A
// 2.30 or older archive leaves an existing type's length as it is, unless it counts the type (one day) or brings it
// back every week past 7 days (7), each logged; its events keep their hours.
// v2.33: a duty may be held by a publisher group or by free text. `part-presets.ndjson` and
// `programme-template-service-roles.ndjson` gain `allowsGroup` and `allowsText`; `programme-service-role-assignments.ndjson`
// gains those, `assigneeGroupId` (re-pointed through the archive's groups) and `assigneeText`. A restore keeps what the
// app would save: a group or a text only on a duty that allows it, never beside a person, a group only if it came back,
// a text cleaned as the form cleans it and no longer than it takes; a blank or non-text value is dropped. Whatever is
// left out is named in one log line, and the import goes on. A 2.32 or older archive restores every duty as before.
// v2.34 carries the repetitions: `recurrence-rules.ndjson` (each one's kind, weekday, hours, name,
// values, assignees and validity — not its mark, as a kind's is not carried either), and `events.ndjson` gains
// `recurrenceRuleId`, `occurrenceDay`, `changedOnce` and `schedulesGivenAt`. A restore brings each repetition back under
// its restored kind and each event's link as they were, leaving out (and logging) a row the database would refuse or a
// link that cannot hold; values and assignees come back empty until the repetition form sets their shape. A 2.33 or
// older archive carries none: each recurring kind gets its repetition from its first restored event, as before.
// v2.35 carries a repetition's values and assignees: `recurrence-rules.ndjson`'s `fieldValues` keep each
// answer by question id (`{ value, memberId }`), its `assignees` each in-form duty's member by the duty's template
// service id, as the archive names template duties. A restore re-points them through the restored questions, services
// and members, leaving out (and logging) one that did not come back. A 2.34 archive's are empty: none was ever set.
// v2.36 carries who an event is for: `event-audiences.ndjson` holds a line for each event, repetition and
// kind that is not for everyone, with its groups, roles and members, none left included. A restore re-points them, leaving
// out (and logging) those that did not come back; the event, repetition or kind stays private. A kind counted midweek or
// weekend comes back for everyone. An existing kind without a line keeps its default, so that a restore opens nothing. A
// 2.35 or older archive has no such file: its events are for everyone.
// v2.38 names the template items: the template parts and duties, their allowed roles and rooms, the
// events' `partId` / `servicePartId` and a repetition's assignees are keyed by the template item's id, not by the old
// row's. An importer resolves every such id through its id map, whatever the version, so an archive of 2.37 or older
// (the old rows' ids) restores as before.
// v2.41 carries how a meeting takes place: `events.ndjson` and `recurrence-rules.ndjson` gain `format`, the Prisma
// enum's member (`OnSite`, `Hybrid` or `Remote`), or null when not set. A restore reads only those three names: any
// other value, or none, restores as not set. No « Format » question is read as the format of an older archive.
// v2.42 carries a repetition's duties given to a group or a text: `recurrence-rules.ndjson`'s `assignees` keep a person as
// the bare member id (as before), a publisher group as `{ group }` (re-pointed through the archive's `publisher-groups`) and
// a free text as `{ text }`. A restore keeps a group or a text only on a duty that allows it, and a group only if it came
// back, logging what it leaves out. A 2.41 or older archive has persons only.
// v2.40 stops naming the type a template part or duty is filed under (`templateId`): a schedule template
// owns its items, and a type reaches them through the schedule templates it links. Its parts and duties come in order
// (by position, then id). An importer files an item of an older archive, which names its type alone, into the type's
// first schedule template of its sort, made when missing (ensureKindScheduleTemplate), as a 2.20 archive's are.
// v2.39 stops carrying what the drop of Event.status and of the kind-level recurrence columns removes (16):
// `events.ndjson` no longer has `status` (each schedule's own status is in `schedules.ndjson`), and
// `programme-templates.ndjson` no longer has `weekDay`, `isRecurring`, `startTime` or `endTime` (a kind's repetitions are
// in `recurrence-rules.ndjson`, 2.34). It carries each event's `contentChangedAt`, the untouched mark, which a
// restore sets once the event's content is in, so a restored event a person changed is not taken for an untouched one.
// A 2.38 or older archive restores as before: its event statuses still go through the restore's archived map, and its
// recurrence is read where it was; an archive without the mark gives each restored event the mark its content gives.
// v2.37 stops carrying `programme-template-responsibles.ndjson`: a type holds no responsibles of its own besides its
// role (`responsibleRoleId`, 2.26), each schedule template carrying its own (2.21). A restore still reads the file from
// an older archive, without writing it anywhere: for a 2.20 or older archive, which has no schedule templates, it gives
// their responsibles as migrating live data did, the duties inheriting the programme's; a newer archive's says nothing.
// v1.x archives are listed here so the import path reports them with a warning rather than rejecting outright;
// `migrateLegacyUsersNdjson` splits their `users.ndjson` before the import runs.
// v2.43 carries « À tour de rôle »: a `fieldValues` answer or an `assignees` duty may be a rotation, `{ turns, from,
// swaps }`, its turns in the shapes above (an empty turn as null) and its swap records by Monday. A restore keeps each
// turn's position, an empty one where a turn did not come back. A 2.42 or older archive has only single values, which
// come back as « Toujours ».
// v2.44 carries `workbooks.ndjson`: the midweek workbooks kept for their weeks (one row per issue, its weeks as read, its
// uploader's account). A 2.43 or older archive has none, and the restore keeps none.
// v2.45 carries `workbookFilledAt` on each schedule (when the workbook's proposal was applied to it). A 2.44 or older
// archive has none, and the restore leaves every schedule unmarked.
// v2.46 carries `proposesWorkbook` on each event type. A 2.45 or older archive has none: an existing type keeps its
// setting, a new one starts without it.
// v2.47 carries `unreadWeeks` on each workbook (the Mondays its read could not make out). A 2.46 or older archive has
// none, and the restore keeps none.
export const SUPPORTED_ARCHIVE_VERSIONS = [
  '1.0',
  '1.1',
  '2.0',
  '2.1',
  '2.2',
  '2.3',
  '2.4',
  '2.5',
  '2.6',
  '2.7',
  '2.8',
  '2.9',
  '2.10',
  '2.11',
  '2.12',
  '2.13',
  '2.14',
  '2.15',
  '2.16',
  '2.17',
  '2.18',
  '2.19',
  '2.20',
  '2.21',
  '2.22',
  '2.23',
  '2.24',
  '2.25',
  '2.26',
  '2.27',
  '2.30',
  '2.32',
  '2.33',
  '2.34',
  '2.35',
  '2.36',
  '2.37',
  '2.38',
  '2.39',
  '2.40',
  '2.41',
  '2.42',
  '2.43',
  '2.44',
  '2.45',
  '2.46',
  '2.47',
] as const

export interface ManifestJson {
  version: string
  exportDate: string
  sourceApp: string
  entityCounts: Record<string, number>
}

export interface ExportOptions {
  includeFiles: boolean
  includeAuditLogs: boolean
}

export interface ImportConflict {
  entityType: string
  naturalKey: Record<string, unknown>
  existingId: number
  action: 'skip' | 'update'
}

export interface ImportSummary {
  entityCounts: Record<string, number>
  conflicts: ImportConflict[]
  warnings: string[]
}

// Ordered by dependency — later entities reference earlier ones
export const ENTITY_FILES = [
  'congregation',
  'settings',
  'roles',
  'role-permissions',
  'members',
  'user-accounts',
  'user-role-assignments',
  'member-role-assignments',
  'congregation-user-permissions',
  'publisher-groups',
  'publisher-activities',
  'pioneer-enrolments',
  'emergency-contacts',
  'pioneer-goals',
  'speaker-congregations',
  'external-speakers',
  'our-speakers',
  'territories',
  'territory-kinds',
  'territory-kind-allowed-roles',
  'territory-card-overlays',
  'territory-perimeter',
  'buildings',
  'building-entrances',
  'building-accesses',
  'building-residential-data',
  'territory-entrance-links',
  'building-entrance-links',
  'attributions',
  'part-presets',
  'programme-templates',
  'schedule-templates',
  'kind-schedule-templates',
  'event-kind-fields',
  'programme-template-parts',
  'programme-template-part-allowed-roles',
  'schedule-template-rooms',
  'programme-template-part-rooms',
  'programme-template-service-roles',
  'programme-template-service-role-allowed-roles',
  'programme-template-responsibles',
  'recurrence-rules',
  'events',
  'event-audiences',
  'absences',
  'attendance',
  'workbooks',
  'event-field-values',
  'schedules',
  'schedule-rooms',
  'programme-part-assignments',
  'programme-part-rooms',
  'programme-part-assignment-allowed-roles',
  'programme-service-role-assignments',
  'programme-service-role-assignment-allowed-roles',
  'board-sections',
  'board-section-visibility-roles',
  'board-documents',
  'board-document-versions',
  'board-dynamic-document-settings',
  'consent-records',
  'audit-logs',
  'data-deletion-records',
] as const

export type EntityFile = (typeof ENTITY_FILES)[number]

/**
 * Tracks old ID -> new ID mappings per entity type during import.
 */
export class EntityIdMap {
  private maps = new Map<string, Map<number, number>>()

  set(entity: string, oldId: number, newId: number): void {
    let map = this.maps.get(entity)
    if (!map) {
      map = new Map()
      this.maps.set(entity, map)
    }
    map.set(oldId, newId)
  }

  get(entity: string, oldId: number): number {
    const newId = this.maps.get(entity)?.get(oldId)
    if (newId === undefined) {
      throw new Error(`Missing ID mapping for ${entity}#${oldId}`)
    }
    return newId
  }

  getOptional(entity: string, oldId: number | null | undefined): number | null {
    if (oldId == null) return null
    return this.maps.get(entity)?.get(oldId) ?? null
  }
}
