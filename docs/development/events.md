# Events

What is on the congregation's calendar and what is prepared for it: event types, repetitions, events, their schedules,
and the items a schedule holds. Code lives in `features/events` (server, model, ui and routes), with the event
surfaces in `features/dashboard`, `features/display-board`, `features/settings` and `features/attendance` (the
attendance pages, see [Meeting Attendance](./meeting-attendance.md)).

Vocabulary, as the UI names it (in French, English and Portuguese; the code's name is in brackets):

| Term | Meaning | Code |
|---|---|---|
| **Event** | Anything on the calendar: a meeting, the Memorial, a cleaning week, a field service meeting. One day or several. | `Event` |
| **Event type** | What an event is: its name, colour, length, default times, custom fields, attendance kind, audience default, the schedule templates its events start with, and the role responsible for it. Settings › Event types. | `EventTemplate` |
| **Repetition** | A weekly rule that creates the events of a type, one per week, two months ahead. Meetings › Recurring events. | `RecurrenceRule` |
| **Schedule** | One block of an event's content: its spiritual program (parts) or a duty schedule (services, conductors, cleaning…). Each has its own draft or published status. | `Schedule` |
| **Schedule template** | The model of a schedule: its name, kind, responsible role and the parts or duties it starts with. Settings › Schedule templates. | `ScheduleTemplate` |
| **Item** | A part, or a duty, of a schedule. | `Item` |
| **Template item** | A part or duty of a schedule template. | `TemplateItem` |

The UI says “Event” and “Schedule”, and labels the spiritual schedule’s kind “Spiritual” (the `programme` kind in code, “program” in prose).
Use “event” in generic code and copy: some events are not meetings.

## Event types

An event type holds what its events have in common:

- **Name and colour**, read live: renaming a type renames its events on screen, and a schedule keeps the name it was
  given.
- **Length**: a time of day with a start and an end (`wholeDays = false`), or one or more whole days with no times
  (`wholeDays = true`, `durationDays` of them by default, 1 to 31). Whole-day events run from 00:00 on the first day to
  23:59 on the last (`Event.allDay`). A type with several days may recur, and its events then overlap.
- **Default times**, prefilled on new events and repetitions. A type has no weekday and no hours of its own: its
  repetitions hold them. A new event or repetition starts from its latest repetition's hours.
- **Attendance kind** (`attendanceKind`): `none`, `midweek`, `weekend` or `separate`. A type lasting several days is
  always `none`. See [Meeting Attendance](./meeting-attendance.md).
- **Custom fields** (`EventKindField`): a name, an answer type (short text, long text, choice, link, date or person), the
  choices of a choice field, and whether board documents show the field. Answers are `EventFieldValue` rows on each
  event. A person field names someone without giving them a task.
- **Schedule templates it starts with** (`EventKindScheduleTemplate`, in order). A template marked **in the form**
  (`inForm`) has its duties filled in the event form, as a field: the conductors of a field service meeting, the group
  of a cleaning week. The others open from the event's page.
- **Default audience**, copied onto new repetitions and events (see [Audience](#audience)).
- **Responsible role** (`responsibleRoleId`, nullable). Its holders decide the type: they create its events, change
  them and delete them, and manage its repetitions (see [Who may do what](#who-may-do-what)). A type with no responsible
  is left to holders of `CanManagePrograms`.

A type is a **live identity** for its events, and a **template** for what they start with: changing the type's name,
colour or responsible changes every event; changing its suggested schedule templates or its fields affects only new
events. Editing a type never rewrites an existing event.

A type **stands for its schedule templates**. Writers that take a type (creating an event, adding a schedule to it)
write into the type's first schedule template of the item's sort, made by `ensureKindScheduleTemplate` when missing.
A type can be deleted only when no attendance count is recorded on its events. Deleting it deletes its events and
their schedules, its repetitions, and the schedule templates only it uses; the dialog says how many events, past and
upcoming, and how many people are told (`deleteTemplateScheduleTemplates`).

## Repetitions

A repetition (`RecurrenceRule`) belongs to one type and holds the values of the events it creates:

- `weekDay` (0 to 6), `startTime`, `endTime` (or none for a whole-day type);
- `name`, when its events do not take the type's name;
- `fieldValues` (answers by question id, `{ value, memberId }`) and `assignees` (who holds each in-form duty, by template
  item id: a member's id as a bare number, `{ group }` or `{ text }`; see `model/rule-values.ts`), copied onto each event it
  creates by the job, and moved by a change from a date where the event still holds the old value;
- its audience (`EventAudience` rows on the rule);
- `validFrom` and `validUntil` (local days `YYYY-MM-DD`, inclusive; no `validUntil` means open-ended);
- `generatedUntil`, the high-water mark: the day up to which its events exist, or were left out on purpose.

**Rotating values** (“Taking turns”, `model/rule-rotation.ts`). An entry of `assignees` or `fieldValues` is a value or a
rotation `{ turns, from, swaps }`: `turns` the list (an empty turn is `null`, never compacted), `from` the first turn's
day, and `swaps` the weeks changed by an absence (Monday → turn index). `valueOn(entry, day)` resolves a day's value;
`assigneesOn` and `answersOn` resolve a whole map for a day. The job resolves each event on its own `occurrenceDay`
(`giveRuleAnswers`, `giveRuleAssignees`); a change from a date resolves “before” at the event's old day and “after”
at its new one (`giveChangedValues`). `decideRotationSwaps` (`rule-swaps.server.ts`) decides the absence swaps before
the job makes the events and stores them on the rule: a week carrying a record is never decided again, and a list or
first day changed starts without them (`keptValues`). A stored rotation is read by `readRotation`: an unreadable turn
keeps its place as `null`; a bad entry is dropped. The archive is 2.43: a rotation's turns come back in place.

**The job.** `extendRecurringEvents` (`recurring-events.server.ts`) runs daily at 01:00 UTC (see
[Background Processing](./background-processing.md)) for each active congregation, and keeps every repetition in
force two months ahead. It creates only after the repetition's `generatedUntil`, so a deleted or passed week does not
come back. It creates each event with `origin = 'job'`, the repetition's values, and the type's schedules
(`giveKindSchedules`), then marks the schedules the system filled as published (below). Each occurrence is keyed by
`(recurrenceRuleId, occurrenceDay)`, unique, so one repetition makes one event per day. An existing event of the type
at the repetition's exact hours is that day's occurrence, and the job makes no second one; at other hours it is an
event of its own.

**Changing a repetition from a date** (`changeRepetition`; the decisions it applies are pure, in `model/repetition-change.ts`, `model/repetition-change-writes.ts` and `model/repetition-value-plan.ts`). The form saves a “from” date: the current rule's
`validUntil` becomes the day before, and a new rule starts on that day with the new values. Then:

- untouched events of the old rule from that day move to the new weekday within their own week, with their schedules;
  one whose week already has the new day's event is deleted;
- prepared events are offered for moving, and stay where they are when not moved (they become exceptions of the new
  rule, marked `changedOnce`);
- an event with attendance counts never moves.

**Stopping a repetition** (`endRepetition`) sets `validUntil` to its last day. Events after it are deleted with their
schedules after a dialog that says what goes and who is told; events changed on their own, with counts, or already
begun stay. Each person losing a published assignment is told once, in one “Assignments cancelled” e-mail.

**An event on its own.** Changing one event of a repetition marks it `changedOnce`. Later changes to the repetition
leave it alone. Deleting one occurrence is final: the high-water mark stops the job from recreating it.

**Untouched events.** An event is untouched when the job created it, it has no attendance, it is not `changedOnce`, it
holds no field value and no assignee other than its rule's, and nothing it holds was changed by a person. The last
test reads `Event.contentChangedAt`, a mark a database trigger sets on the tables that hold an event's content. Only
untouched events move, or are re-anchored when the congregation's time zone changes, without asking. Deleting always
asks first.

## Events

An event is the calendar entry:

- `name`, `description`, `startDate`, `endDate` (a day, or first and last day), `allDay`;
- `templateId`: its type (`null` for an event of no type, such as one from an old import);
- `origin`: how it came to be: `job`, `manual`, `import` or `attendance` (added afterwards to record its counts, see
  [Meeting Attendance](./meeting-attendance.md#meetings-added-or-removed-from-attendance)). Never inferred from a null
  author;
- `createdById`: the account that created it (null for the job);
- `recurrenceRuleId` and `occurrenceDay`, when it belongs to a repetition;
- `changedOnce`, `contentChangedAt`, `restricted` (see [Audience](#audience));
- `attendance` (one row at most, see [Meeting Attendance](./meeting-attendance.md)) and `fieldValues`.

**An event has no status.** Only its schedules have one. An event shows on every surface that shows events, whatever
its schedules' state, to the people it is for. A surface that shows schedules (the program and duty documents, a
person's assignments, the calendar's draft marks) shows an event only through its published schedules.

**Creating.** By hand, “Create a new event” creates one event of any type, at its own hours. A day on which
the type already has an event is refused, pointing to that event. An event created by hand is never tied to a
repetition, unless its hours are the repetition's exact hours on that day. Every event created gets the type's
schedules, the job's included, so “empty” does not mean “no schedule”. An event without schedules exists only when
they were removed on purpose, or when its type starts with none; then the list offers **Add a schedule**.

**Changing its type** (`changeEventKind`) keeps the schedules chosen, removes the ones unticked with their assignments
(their assignees are told), and adds the new type's suggested schedules that are ticked. A second program is offered
only once the old one is unticked. The person changing it needs the right to change the event and to change events of the new type (see [Who may do what](#who-may-do-what)).

**Deleting** an event deletes its schedules and its attendance counts. Deleting a **schedule** never deletes the event.
A program removed from an event with counts takes its schedule only.

## Schedules

A schedule (`Schedule`) belongs to one event (`eventId`, cascade) and may come from a schedule template
(`scheduleTemplateId`, set null when the template is deleted). Its fields:

- `kind`: `programme` or `duty`. The kind decides the shape of its items: a program's items are parts (section,
  track, duration, speaker and reader slots, external speaker); a duty schedule's are duties (name, preset, person,
  group or text, a second slot). Duty schedules are unlimited, named freely, and numbered in order.
- `status`: `draft` or `published`. Each schedule is published on its own (`publishEventSchedule`,
  `unpublishEventSchedule`), and notifies only its own assignees.
- `name`: copied from the template at creation; renamed on one event only, the template keeps its name.

**At most one program schedule per event**, enforced by a partial unique index on `(eventId)` where
`kind = 'programme'`.

**Status at creation.** A schedule starts as a **draft**, whatever its origin, except one the system fills entirely:
a schedule the repetition job creates whose every slot holds the repetition's own assignee (its in-form duties) starts
**published**, so the event shows to its members at once. A schedule with a slot the repetition leaves open stays a
draft.

**Publishing.** The Publish button of a schedule asks first when some slots have no one yet (“Publish anyway” goes
ahead), then publishes it and tells its assignees: those of a person, of a group's overseer and assistant, and nobody else. “Publish all” on an
event publishes every draft schedule the reader may publish, and reports how many it left to others. In the events
list, bulk publishing acts on schedules only: it reports the drafts seen and the ones the reader may publish.

**Withdrawing** a schedule sends it back to draft: it leaves the board, and nobody is told.

Items are written in schedules only. Every item belongs to **its event's schedule of its kind** (`scheduleId`, with
`eventId` held equal to the schedule's by a composite foreign key on `(scheduleId, eventId)`).

## Items and template items

An item (`Item`) is one part or one duty. Its holders are on the item:

- `assigneeId` (a member), `assigneeGroupId` (a publisher group) or `assigneeText` (free text: another congregation, an
  outside body). **At most one** of the three is set (`Item_assignee_check`). A group or a text is allowed only on a
  duty whose template allows it (`allowsGroup`, `allowsText`). A deleted group leaves its duties open.
- `assistantId`: the second slot (a part's reader, a duty's assistant), when the preset has one.
- `allowedRoles` (`ItemAllowedRole`, per slot `main` or `second`): the roles that may hold the slot.
- `rooms` (`ItemRoom`): the rooms a part is held in, when the schedule has several rooms.
- `templateItemId` (the template item it was copied from, nullable), `presetId`, `order`, `note`, `hasConflict`.

A template item (`TemplateItem`) belongs to a **schedule template** (`scheduleTemplateId`), which is required. It has
the same content fields as an item, and `allowedRoles` (`TemplateItemAllowedRole`), `allowsGroup`, `allowsText` and its
rooms. When an event is given a schedule, its items are copied from the template items; the item keeps the template
item's id, and the event's own changes stay on the item.

Reads of a type's or a schedule template's items go through `template-item-reads.server.ts`; reads of an event's items
through the events' own queries. A schedule template's items are its parts (spiritual) or its duties (duty), and
`TemplateItem.scheduleTemplateId` decides which.

## Schedule templates

A schedule template (`ScheduleTemplate`) is a shared model of one schedule:

- `kind`: `programme` or `duty`;
- `name`, or a catalogue `key` (`programme`, `services`) when the congregation has not named it; the “Services”
  label comes from the catalogue, not from a stored language. Never both;
- `responsibleRoleId`, nullable: the role whose holders fill and publish the schedules made from it, on every event
  (see [Who may do what](#who-may-do-what));
- its items, its rooms, and the event types that suggest it (`EventKindScheduleTemplate`).

Two schedule templates cannot share a name, whatever the case or accents. A type may use one spiritual
template and as many duty templates as it needs; each duty template reads as its own name in the schedule list. Deleting a
template leaves the schedules already made from it as they are, and the types that suggested it stop suggesting it.

## Who may do what

The rules are in `features/events/server/schedule-rights.server.ts`. Permission keys are in
[Permissions and Roles](./permissions-and-roles.md#event-rights-by-schedule).

| Action | Who |
|---|---|
| See every event, drafts included | `CanManagePrograms`, `CanAssignProgramParts`, `CanPublishPrograms` |
| Fill a schedule (its items and their holders) | `CanManagePrograms`, `CanAssignProgramParts`, or the responsible of the schedule's template, for its schedules only. `CanPublishPrograms` alone does not fill |
| Publish or withdraw a schedule | `CanPublishPrograms`, or the responsible of its template, for its schedules only |
| Change a schedule's structure (“Edit the schedule”: parts or duties, rooms) | `CanManagePrograms`, or the responsible of its template |
| Add a schedule of a template to an event | `CanManagePrograms`, or the template's responsible, who may add one to an event as well as fill and publish it |
| Create, change (date, hours, fields, audience, type) or delete an event | `CanManagePrograms`, or the responsible of its type. Moving to another type needs both types |
| Manage a type's repetitions (Meetings › Recurring events) | `CanManagePrograms`, or the responsible of its type. A schedule's responsible has no access |
| Edit a type in Settings | `CanManageProgramTemplates`, or the type's responsible |
| Edit a schedule template in Settings | `CanManageProgramTemplates` |

A type's responsible has **no right over its schedules**, and a schedule template's responsible has **no event-level
right**: a duty holder who is not responsible for the template cannot change an event's date.

The help articles name the two roles as `KindResponsible` (a type's responsible, for the repetitions) and
`ScheduleResponsible` (a schedule template's responsible, who may open the schedules they fill). Both are listed in
`app/features/help/model/help.type.ts`, beside the permissions.

## Audience

An event is **for everyone** by default. It can instead be restricted to an audience (`restricted = true`, `EventAudience`
rows): publisher groups, roles, and chosen people, combined. A type gives the default, a repetition carries it, and an
event may change it for itself.

- A type counted in attendance (`midweek`, `weekend`) is always for everyone. A type counted apart (`separate`) may
  have an audience.
- A restricted event whose audience is all gone (groups deleted, roles or people removed) **stays private**: only its
  preparers and its assignees see it.

`seenBy(viewer)` (`event-visibility.server.ts`) is the one rule every reader takes. A reader sees an event when:

- the reader prepares programs (`CanManagePrograms`, `CanAssignProgramParts` or `CanPublishPrograms`): every event;
- the event is for everyone (`restricted = false` with no audience rows);
- the reader is a member of one of its groups (including a group they lead or deputise for), or holds one of its roles
  (read at the time of reading), or is one of its people;
- the reader is responsible for its type, or for one of its schedule templates, through a role they hold;
- the reader holds a duty or a part on one of its **published** schedules, personally or through a group.

Groups and roles are read when the reader reads, so moving to another group moves the events the person sees.
Paper and readers without an account see only the events for everyone.

## Visibility

The rule has two halves, and every surface takes the one its content needs.

| Surface | Shows |
|---|---|
| Event surfaces: the events list and calendar, the “Events list” document, the calendar feed, an event's page, the dashboard's next-meeting card, the attendance pages | Every event the reader may see (`seenBy`), whatever its schedules' state |
| Schedule surfaces: the program and duty documents, a person's assignments, the “Needs attention” reminders | Only events with a published schedule (`shownOnSchedules`: `SHOWN_ON_SCHEDULES` and `seenBy`), and of those only the published schedules |
| Items and parts (`VISIBLE_ITEM`) | Only items of a published schedule |

Attendance is the exception: the attendance page, its side panel, its exports, the dashboard's attendance card and the
program's “Attendance last week” line read every event of a counted type, published or not, that the
reader may see. See [Meeting Attendance](./meeting-attendance.md).

A draft schedule is invisible to members on schedule surfaces. The prepared-and-unpublished state is only shown to
preparers.

## Calendar and list

The list (Meetings › Events) is where schedules are prepared and published: one line per event, one tag per schedule
the reader may see (empty, unfilled, filled, to publish, published, or who holds its only slot). The calendar shows one
week, with events of several days as a band across the top. Both show every type by default; the reader's “Types”
filter is remembered on the device.

## Code map

| Concern | Files (under `app/features/events/`) |
|---|---|
| Visibility, audience | `server/event-visibility.server.ts`, `model/visibility.ts`, `model/audience.ts`, `server/event-audience.server.ts` |
| Rights | `server/schedule-rights.server.ts`, `server/kind-responsible.server.ts`, `server/events-auth.server.ts` |
| Repetitions and the job | `server/recurring-events.server.ts`, `server/give-kind-schedules.server.ts`, `server/change-repetition.server.ts`, `server/change-repetition-writes.server.ts`, `server/rule-values-changes.server.ts`, `server/end-repetition.server.ts`, `server/untouched-event-filter.ts` |
| Schedules and their publication | `server/schedules.server.ts`, `server/event-publishing.server.ts`, `server/schedule-templates.server.ts` |
| Items and template items | `server/item-projection.server.ts`, `server/template-item-reads.server.ts`, `server/template-owner.ts`, `server/schedule-template-items.queries.ts` (settings) |
| Type changes | `server/event-kind-change.server.ts`, `server/delete-template.server.ts`, `server/delete-events.server.ts` |
| Visiting speakers (lists received, our list, the directory) | now in `features/speakers` (`speaker-list-*.ts`, `read-received-list.ts`, `apply-speaker-list-update.server.ts`); see [Received speaker lists](./speaker-lists.md) |
| The midweek workbook: PDF reading, what is kept (unread weeks included), the proposal. Its apply writes the programme and lives here: `server/apply-workbook-proposal.server.ts`, `server/workbook-apply-writes.server.ts`, `server/workbook-apply-checks.ts` | `app/features/workbook/` (`model/workbook.type.ts`, `model/workbook-text.ts`, `model/workbook-parse.ts`, `model/workbook-proposal.ts`); see [The midweek meeting workbook](./workbook.md) |

## Data transfer

Events, types, repetitions, schedules, schedule templates, their items and the audiences travel in the archive. See
[Data Transfer](./data-transfer.md) for the files and the rules for older archives.
