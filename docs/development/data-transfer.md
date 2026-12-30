# Data Transfer Internals

Implementation reference for contributors working on the export/import flow. The user-facing description lives in [docs/product/data-transfer.md](../product/data-transfer.md).

## Archive format

A `.unitae` archive is a ZIP with three top-level entries:

| Entry                  | Purpose                                                                                                                                                                                                                           |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest.json`        | Archive version, export date (ISO 8601), source application identifier (`"unitae"`), and per-entity row counts                                                                                                                    |
| `data/<entity>.ndjson` | One file per entity type, in newline-delimited JSON. Each line is one row. Every file is written, empty when there are no rows (`audit-logs` only with `includeAuditLogs`): a restore tells a newer archive by a file being there |
| `files/`               | Uploaded user files (board PDFs, territory cards). Only present when the export was created with `includeFiles: true`                                                                                                             |

The archive version is a constant at the top of `app/features/settings/server/data-transfer.type.ts` (`ARCHIVE_VERSION`, currently `2.52`). The list of versions an import accepts is `SUPPORTED_ARCHIVE_VERSIONS` in the same file; a version outside it is reported as a warning and skipped. Bump the constant when the on-disk shape changes, and add the previous value to the list when its archives still import.

### Events in the current archive (2.52)

| File | Carries |
| --- | --- |
| `events.ndjson` | Each event: name, dates, `allDay`, `format` (`OnSite`, `Hybrid`, `Remote`, or null), its type, `origin`, `createdById`, `recurrenceRuleId`, `occurrenceDay`, `changedOnce`, `schedulesGivenAt`, `contentChangedAt`. No status. |
| `programme-templates.ndjson` | Each event type: name, colour, `attendanceKind`, `wholeDays`, `durationDays`, `responsibleRoleId`, default times, `proposesWorkbook` (a midweek type proposes its workbook). No weekday, hours or recurrence. |
| `workbooks.ndjson` | The midweek workbooks kept for their weeks: one row per issue, its weeks as read, `unreadWeeks` (the Mondays the read could not make out), its uploader's account. See [the workbook](./workbook.md). |
| `setting` rows in `settings.ndjson` | Each congregation setting, the workbook's slot choices (`workbook.slot-choices`, each slot by a custom type's key) among them. |
| `recurrence-rules.ndjson` | Each type's repetitions, ended ones included: weekday, hours, name, `format`, field values, assignees, validity. No high-water mark. |
| `event-audiences.ndjson` | Each audience that is not for everyone: groups, roles and people, none left included. |
| `event-kind-fields.ndjson`, `event-field-values.ndjson` | Custom fields of the types and the answers on each event. |
| `kind-schedule-templates.ndjson` | Which schedule templates each type suggests, in order, and `inForm`. |
| `schedule-templates.ndjson` | Each schedule template: name or catalogue key, kind, responsible role. |
| `schedules.ndjson` | Each event's schedules with their own status, and `workbookFilledAt` (2.45) when the workbook's proposal was applied to the program. |
| `schedule-template-rooms.ndjson`, `schedule-rooms.ndjson` | The rooms of the templates and of each event's schedule. |
| `programme-template-parts.ndjson`, `programme-template-service-roles.ndjson` | The template items: parts and duties, ordered by position then id, each with its schedule template's id. No `templateId`. |
| `programme-part-assignments.ndjson`, `programme-service-role-assignments.ndjson` | The items of the events, with their holders (person, group or text) and their schedule. |
| `attendance.ndjson` | The counts, keyed to their event. See [Meeting Attendance](./meeting-attendance.md). |

Items are keyed by the item's own id, and a restore maps each id through the archive's id map.

### Campaigns in the current archive (2.52)

| File | Carries |
| --- | --- |
| `campaigns.ndjson` | Each publishing campaign: name, notes, dates, rest period, its start and end options, `activatedAt`, `endedAt`. |
| `campaign-territories.ndjson` | The territories each campaign covers. No row for a campaign that covers them all. |
| `attributions.ndjson` | Each loan, with `campaignId`, `pausedAt` and `pausedByCampaignId`. |

`importCampaigns` runs after the territories and before the loans. A campaign the congregation already has (same name and
dates) keeps its own state. A running one that cannot go on there is restored as ended; the ones left out are listed in its
doc comment. Once the loans are in, `settleEndedCampaignLoans`, the code a campaign's end runs, settles those of the
campaigns that ended this way, without telling anyone.

### What each older version restores as

A restore accepts every version in `SUPPORTED_ARCHIVE_VERSIONS`. Where a version added a file or a field, an older
archive without it restores the rule given here. Versions 2.28, 2.29 and 2.31 were never released.

| Version | Added | An archive of an older version restores as |
| --- | --- | --- |
| 2.52 | `letter`, `durationDays`, `isSurveyed` and `entranceName` on each type in `territory-kinds.ndjson`; `type` on a territory and `kind` on an entrance name any type by its `key` | Up to 2.51, as the migration converted a congregation: hotels, universities and laundromats become types of its own where the archive uses them, with letters H, U and L, and are left out where it does not; the durations come from the archived settings |
| 2.51 | `zone` on each territory in `territories.ndjson`, and `mode` (`Entrance` or `Zone`) on each type in `territory-kinds.ndjson` | Up to 2.50, both as they are here: a territory keeps its zone, a type the way it is made |
| 2.50 | `publisherSince` on each person in `members.ndjson`: when a student became a publisher | Up to 2.49, null: a former student's reports are expected from the restore, like everyone else's |
| 2.49 | `speakerLabel` and `readerLabel`, a part's own names for its two roles, on each part in `programme-template-parts.ndjson` and `programme-part-assignments.ndjson` | Up to 2.48, null: a part of no kind shows the default names, any other its kind's, as always |
| 2.48 | `campaigns.ndjson`, `campaign-territories.ndjson`, and `campaignId`, `pausedAt`, `pausedByCampaignId` on each loan in `attributions.ndjson` | Up to 2.47, no campaign: every loan comes back as regular work, none paused, its due date as archived |
| 2.47 | `unreadWeeks` on each workbook in `workbooks.ndjson`: the Mondays the read could not make out | Up to 2.46, none: a kept workbook lists no unread week |
| 2.46 | `proposesWorkbook` on each event type in `programme-templates.ndjson`: a midweek type proposes its workbook on creation | Up to 2.45, no type proposes it: an existing type keeps its setting, a new one starts without it |
| 2.45 | `workbookFilledAt` on each schedule in `schedules.ndjson`: when the workbook's proposal was applied to the programme | Up to 2.44, no schedule is marked: the programme stays offered « Fill from the workbook » until it is filled |
| 2.44 | `workbooks.ndjson`: the midweek workbooks kept for their weeks, one row per issue, its uploader remapped to the imported account | Up to 2.43, none kept |
| 2.43 | A `fieldValues` answer or an `assignees` duty may be a rotation (`{ turns, from, swaps }`), each turn in the shape above, an empty turn as null | Up to 2.42, single values only; each comes back as a single value under the “Always” option |
| 2.42 | A repetition's duty given to a publisher group (`{ group }`) or a free text (`{ text }`); a bare member id still means a person | Up to 2.41, persons only |
| 2.41 | `format` on events and repetitions, the Prisma enum's member or null | Up to 2.40, not set (null). No “Format” question is read as the format |
| 2.40 | Template items carry no `templateId`; ordered by position then id | A version up to 2.39 names its type on each item: the item goes into the type's first schedule template of its sort, made when missing |
| 2.39 | Events have no status; the type's weekday, hours and recurrence are no longer exported; `contentChangedAt` | An event's status goes to its schedules (up to 2.38, the archived status is applied to the schedules made); a kind's recurrence is read where the archive kept it |
| 2.38 | Template items' ids (parts, roles, rooms, repetition assignees) | Old row ids, resolved through the id map |
| 2.37 | `programme-template-responsibles.ndjson` no longer written | Read, never written. A version up to 2.20 gives its schedule templates their responsibles, as migrating did |
| 2.36 | `event-audiences.ndjson` | Up to 2.35, every event is for everyone; a kind counted midweek or weekend is for everyone in any case |
| 2.35 | Repetitions' field values and assignees by question, member and service id | Up to 2.34, empty |
| 2.34 | `recurrence-rules.ndjson`; the event links to its repetition | Up to 2.33, each recurring type gets one repetition from its first restored event |
| 2.33 | Groups and text on duties | A duty keeps its person only; a group or text is kept only where the duty allows it and the group came back |
| 2.32 | `wholeDays`, `durationDays` on types; `allDay` on events | Up to 2.31, the type keeps its length, except a type counted in attendance that lasts several days, restored as one day |
| 2.30 | `inForm` on suggested schedule templates | Up to 2.27, the link comes back out of the form (2.28 and 2.29 never released) |
| 2.27 | Custom fields and answers | Up to 2.26, none |
| 2.26 | `responsibleRoleId` on types | Up to 2.25, left as the restore found it |
| 2.25 | Board documents choose the schedules they show, by template, name or key | Older configuration (`dutyTemplates`) is re-pointed through the imported templates |
| 2.24 | `schedule-rooms.ndjson`, `programme-part-rooms.ndjson` | Up to 2.23, no rooms |
| 2.23 | An item may belong to no type (`templateId` null) | Restored under its schedule template; one whose schedule template is missing is left out |
| 2.22 | Schedule template rooms and the rooms of each template part | Up to 2.21, a part in several rooms comes as one copy per room and is merged |
| 2.21 | `schedule-templates.ndjson`, `kind-schedule-templates.ndjson`, `schedules.ndjson` | Up to 2.20, no schedules: the restore gives them by the `add_schedules` migration's rule |
| 2.20 | `absences.ndjson` has no `legacyEventId` | - |
| 2.19 | `absences.ndjson` | Up to 2.18, day-off events come back as absences of their author's record |
| 2.18 | `origin` on events | Up to 2.17, a bare event with no author is the job's, the others `import` |
| 2.17 | `order` on services | Services numbered by their id in the archive |
| 2.16 | Event `status`, `startTime`, `endTime` on types, `dynamicConfig` on board documents | Up to 2.15, events import as drafts |
| 2.15 | `attendance.ndjson`, `attendanceKind` | Up to 2.14, no counts; a type gets the default of its key |
| 2.14 | Our speakers (`our-speakers.ndjson`), sending dates | No entry, no sending dates |
| 2.13 | Speaker congregations; contacts on external speakers | One congregation per spelling of the free-text name |
| 2.12 | `member-role-assignments.ndjson` | A linked login's roles move to its record |
| 2.11 | `arrivedAt`, `lastPastoralVisitAt` on members | Left empty |
| 2.10 | `locale` of accounts | Accounts follow the congregation's language |
| 2.9 | `appearance` of board documents | Defaults |
| 2.5 to 2.8 | See the comment on `ARCHIVE_VERSION` in `data-transfer.type.ts` | Each as its comment states |
| 2.4 | Pioneer enrolments | Backfilled from the activity history on import |
| 2.3 | Pioneer goals | Defaults: no overrides |
| 2.2 | Emergency contacts | No emergency table |
| 2.1 | Renamed audit models | Mapped on import |
| 2.0 | Split of users into members and accounts | Pre-2.0 archives: see Known gaps in `CLAUDE.md` |

A restore keeps what the app would have saved. A row the database would refuse, and a link that cannot hold, is left
out and named in one log line; the import goes on.

v1.x archives are importable through `migrateLegacyUsersNdjson` (defined in `migrate-legacy-users-ndjson.server.ts`, called from `import-congregation.server.ts`), which runs at the top of `validateImport` / `runImport` and synthesizes `members.ndjson` + `user-accounts.ndjson` from the legacy `users.ndjson` directly inside the in-memory zip. The split mirrors the schema migration heuristic: rows with publisher signals (`isPublisher`, baptism date, helder/servant/anointed flag, group membership) yield a Member, and rows whose email isn't `*.placeholder.unitae.app` yield a UserAccount linked to that Member via the preserved id space. Downstream import functions then read the v2.0 layout uniformly — no v1.x branch beyond the shim. Placeholder-email accounts are dropped, and the operator receives a warning summarising the split counts.

Compression is `DEFLATE` via [`jszip`](https://stuk.github.io/jszip/). Buffers are produced in memory; very large exports may need to switch to streaming if memory pressure becomes a concern.

## Entity export ordering

Entities are exported in dependency order so an import can replay them top-down without missing references. The steps live in five section modules (`export-congregation-people`, `-territories`, `-meetings`, `-events` and `-board`, all `.server.ts` beside `export-congregation.server.ts`), and `buildExportSteps` in `export-congregation.server.ts` assembles them in order. Order matters: territories before campaigns, campaigns before attributions, board sections before board documents, members before user-accounts (so `UserAccount.memberId` can resolve via the id map), pioneer enrolments after members (their FK is the composite `[memberId, congregationId]`), etc.

## Backward compatibility — pre-1.1 archives

`1.0` archives are missing every feature table added after the export first shipped (custom roles, role-permissions, user-role-assignments, board section visibility, allowed-roles on template parts / template service parts and their per-event copies, external speakers, territory card overlays, territory perimeter). The import accepts them with a warning and proceeds — those tables stay empty on the target.

Archives created before [#149](https://github.com/Unitae/unitae/issues/149) carry `data/congregation-user-permissions.ndjson` — the direct user→permission grants that existed before roles became the only carrier. Current exports omit the file entirely; those grants now travel as `roles`, `role-permissions` and `user-role-assignments`. On import, `importCongregationUserPermissions` still reads it, but only an `admin` grant survives: it lands on the `admin` system role (see [Role kinds](permissions-and-roles.md#role-kinds)). Every other legacy grant is logged and dropped — the role-per-permission shape that used to catch them was removed in `20260826120000_replace_auto_roles_with_admin_role`, so restoring a pre-#149 archive means re-granting those permissions through roles that mean something.

A further subset, created before [PR #152](https://github.com/Unitae/unitae/pull/152), uses the older filename `data/congregation-user-roles.ndjson` with a `roleKey` field. That rename was a pure terminology change (`UserRole` → `Permission`, key values preserved); the importer falls back to the legacy filename when the current one is missing, and routes it through the same path.

When extending `ENTITY_FILES`, bump `ARCHIVE_VERSION` and add the previous value to `SUPPORTED_ARCHIVE_VERSIONS` if you want existing archives to keep importing.

## Conflict resolution on import

The validator scans for natural-key collisions before any write. Decisions per entity type:

| Entity          | Detection                                     | Same congregation                                                                                                                             | Different congregation |
| --------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| User accounts   | matching `email`                              | Update in place (link to imported member when present)                                                                                        | Skip with warning      |
| Members         | (none — fresh ids per import)                 | Always insert                                                                                                                                 | n/a                    |
| Territories     | matching `number`                             | Update in place; one whose type changes loses its zone and its entrances, and the validator names it. Then the zones take the entrances of types made by zone                                                                                                                               | n/a (RLS-scoped)       |
| Territory types | matching `key`, else a custom one of the same name, at the import: the validator does not list them | Matched in the language of the person importing, in the check and in the job. Everything set on it comes from the archive, except its letter, and its name when another type here has it; roles are added to those here; it stays surveyed if it was. One that arrives takes the archive's letter, or two letters when another type has it. Types are restored before the territories and entrances | n/a (RLS-scoped) |
| Campaigns | matching name and dates, at the import: the validator does not list them | Kept as it is; the archive's loans join it | n/a (RLS-scoped) |
| Event templates | matching compound key `(key, congregationId)` | Update in place (name, description, colour and how it counts in attendance only when the archive carries them; its repetitions come with the repetitions, 2.34) | n/a                    |

Other entities are inserted as-is; the import flow reassigns primary keys and stitches relationships through `EntityIdMap`.

## Identity remapping

Imported rows get fresh database identities. The `EntityIdMap` (defined in `data-transfer.type.ts`) tracks the mapping from source ID → new ID per entity type so that foreign-key references in subsequent steps are rewritten. Anything that holds a reference to an exported entity must look itself up in the map, not in the raw NDJSON.

An entrance's position is not archived: it is the centre of its placed buildings, and the import works it out for an archive of any version.

Schedules (2.21) are restored in `ENTITY_FILES` order through the id map: schedule templates before the template items, their links after the templates, each event's schedules before its items. Last, `settleImportedSchedules` (`import-schedules.server.ts`) places whatever came without a schedule; for an archive older than 2.21, which carries none, that is every template and event, by the `add_schedules` migration's rule, so restoring it gives what migrating live data gives.

A programme template's rooms (2.22) come back after that step, once every template part is in its schedule template (`import-template-rooms.server.ts`): the main room the database gave the template takes its archived name, the other rooms come back in their order, and each part is held in its rooms. An older archive's copies of a part are merged instead, their meeting parts and event parts pointed at the part kept.

Repetitions (2.34) come back right after the events, the congregation's own (those seeding gave) cleared first when the archive brings any, with each restored event's link to its occurrence (`import-recurrence-rules.server.ts`), in the same transaction, so the recurring-events job's first run reads them. The meeting steps end with `syncRecurringKinds`, which links each recurring kind's restored events to their occurrences, creating no event. An archive with no `recurrence-rules.ndjson` at all is 2.33 or older (since 2.34 every file is written, even empty): for it alone, each kind gets its repetition from what the archive said of the kind (`importEventTemplates` answers its weekday and hours), starting on its first restored event. A newer archive's kinds never get one from their weekday. No mark is restored, for a kind or a repetition, so the job starts again after each kind's last restored meeting: an occurrence deleted on purpose after it, within the two months the job had created, comes back on the job's next run.

Whether an event is untouched (the only events that move or go with their type by themselves) rests on the untouched mark the database keeps, `Event.contentChangedAt`. The importer's writes of an event's items, schedules, rooms and answers set it, as any writer does, so the restore sets each restored event's mark last, once every writer has run: from 2.39 on, to the mark the archive gives it (`restoreContentMarks`, null for an event nobody changed). A job meeting the archive left untouched therefore comes back untouched, and moves with its repetition again, while one a person changed comes back with its archived date. An archive before 2.39 carries no mark, and its restored events keep the mark their writes gave: marked when they hold content, unmarked when they hold nothing. The mark of a restored event whose archived value cannot be read is set to the restore's own time: read as changed.

## Background processing

Export and import run as BullMQ jobs through the `data-transfer` queue (`data-transfer-queue.server.ts`). Progress (0–100) is updated via `job.updateProgress` and read by the import and export page while the job runs. The handler lives in `app/features/settings/jobs/handle-data-transfer-work.server.ts`.

The archive check of an upload is a separate job on the `data-check` queue (`data-check-queue.server.ts`), run by `handle-data-check-work.server.ts` in the check worker, which has its own concurrency so a check never waits behind another congregation's import. It reads the archive and returns its summary (what it holds, conflicts, warnings), written in the uploader's language: the upload's locale is in the job's data. Results are kept for an hour, the page reads them until the import is confirmed. The confirmation is refused unless that check passed for the same account and archive, so `confirm-import` only ever imports what the check showed. A check whose archive is refused (`Invalid archive:`, see below) is told apart from one that broke, from the failed job's reason. A check still waiting past `CHECK_START_LIMIT_MS` (ten minutes) since it was queued, and never picked up by a worker, is reported as `not-started`: the page stops following it, says so, and logs one warning per check. The job stays queued, so a worker that returns later still runs it; the check the page shows then has its result, and an expired one asks for the file again.

The page follows its jobs through `/settings/data/progress` (`routes/data/progress.tsx`): it answers only the state and progress of the jobs the page follows, under the same rights, and the page revalidates only when one of those states changes.

## Audit

- Export emits `AuditAction.CongregationExported` with `entityCounts`, `includeFiles`, `includeAuditLogs` in metadata.
- Import emits `AuditAction.CongregationImported` after the writes complete.

## Storage

Archives land in the configured file storage (S3 or local) under `{congregationId}/exports/{jobId}.unitae`. Uploads land under `{congregationId}/imports/{uuid}.unitae`. The daily retention job (`purge-archives.server.ts`) deletes exports after 30 days and uploads after one, reading the storage itself, so archives the queue has forgotten go too; an upload also goes as soon as its import succeeds. With S3, the storage credentials need the right to list the bucket.

## Limits

Two caps apply to an upload. The request body is capped upstream by the server's body limit (501 MB for this route, `body-limit.js`), and `MAX_IMPORT_SIZE` (`app/features/settings/routes/data/_data-action.server.ts`) caps the archive part itself: a larger one is refused as too large. The web process streams the upload to storage as it arrives (busboy with `files: 1`, so only the first file part is handed over; then `uploadFileStream` in `file-storage.server.ts`, which counts the bytes). Any refusal or failure deletes what was written, and a refused or failed body is drained so the response still reaches the client. Only the `.unitae` part is kept, and it counts as stored once the whole body has parsed: a body cut short after it deletes it. The web process never opens an archive. The worker opens an archive only through `loadArchive` in `app/features/settings/server/ndjson-archive.ts`, which refuses it before inflating anything when it is over its limits: the entry count, the declared uncompressed size in total and per entry, and the compression ratio. Every entry is then read through `readArchiveFile`, which stops as soon as an entry passes the size its headers declare, so a header that lies cannot make the worker inflate more than it claims. A refusal of the archive is an `ArchiveRefusedError` with the `Invalid archive:` prefix; the page reports it as an archive Unitae does not read.

Exports are unbounded by file size; large exports will eventually OOM the worker because the ZIP is buffered in memory before upload.

## Related

- [Background Processing](background-processing.md) — General BullMQ worker architecture
- [Architecture](architecture.md) — Multi-tenancy, RLS, and request-flow context
