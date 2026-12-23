# Meeting Attendance

Meeting attendance: the two counts taken at every meeting, the figures the secretary reports to the branch,
and the meetings created ahead so there is always one to count. Code lives in `features/attendance`, on top of
`features/events` (recurring events, untouched events), with an entry card on the dashboard and a line on the
board's program document. The events themselves are described in [Events](./events.md).

## Counts

- One `Attendance` row per event (`eventId` unique), created on the first count: `inPerson` (“In the hall”) and `online`
  (“Online”, Zoom and phone together). Each count carries who entered or last changed it (`…ById`, null
  once that account is deleted) and when (`…At`). The total is computed, never stored.
- Null means “not entered”, never 0. A meeting is **complete** when both counts are set; until then it stays out of
  every figure.
- Writes go through `attendance.aggregate.ts` only (`attendance` is in `AGGREGATE_MODELS`). Each count is written on its
  own by an upsert that touches only its three columns, so the hall count and the online count can arrive at the same
  moment; the “set by someone else” rule is a conditional update, never a read-modify-write.
- RLS: the standard congregation policy ([Row-Level Security](./row-level-security.md)).
- Audit: `AttendanceRecorded`, and `AttendanceCorrected` (old and new values) for a change outside the entry window or
  of another account's count.

## Which meetings count

The event type's `attendanceKind` (Settings › Event types, “Attendance”), constrained in SQL:

| Value | Effect |
|---|---|
| `none` | Not counted: no entry, never listed. |
| `midweek` | Midweek average, midweek column of the S-88. |
| `weekend` | Weekend average, weekend column of the S-88. |
| `separate` | Entered and listed apart, kept out of averages and the S-88 (the Memorial). |

Seeded types get their default (`defaultAttendanceKind`: `midweek-meeting` → `midweek`, `weekend-meeting` → `weekend`,
`memorial` → `separate`); duplicating a type copies it. An event without a type never counts. A type counted as
`midweek` or `weekend` is for the whole congregation, and a type lasting several days is always `none`.

Attendance reads every event of a counted type **whatever the state of its schedules**: a meeting whose program is a
draft still takes place. It reads the events the viewer may see (see [Events › Visibility](./events.md#visibility)), so
a counted meeting for one group shows to that group's people and to those who prepare programs.

## Rights

Three permissions, granted only from “Roles and permissions” (category “Meetings”):

| Key | Grants |
|---|---|
| `can-record-attendance` | Enter the counts of a meeting under way, until local midnight. |
| `can-correct-attendance` | Change any count at any time (requires `can-view-attendance`). |
| `can-view-attendance` | The service-year page: figures, history, exports. |

The rule is `attendance/model/attendance-access.ts` (`entryWindow`, `canWriteCount`, `attendanceRights`):

| Situation | Recorder | Corrector |
|---|---|---|
| Before the meeting starts | nothing | anything |
| Under way, count empty or entered by the same account | set / change it | anything |
| Under way, count entered by someone else | read only | anything |
| After local midnight of the meeting day | nothing | anything |

The entry window runs from the event's `startDate` to the end of its local day (congregation time zone).

## Screens

- **Dashboard card** (recorders and correctors): every counted meeting under way today (`listMeetingsUnderWay`), two
  fields each saved on its own, “By you at 10:44” under a saved one.
- **`/attendance`:** with `can-view-attendance`, the service year: metric strip (averages against the same months last
  year, online share, meetings entered), monthly chart, meetings by month and a side panel with one meeting's counts and
  history. With recording rights alone, only today's meetings under way, or when the entry opens next. “Export”
  opens a dialog: format (S-88 PDF at `/attendance/record.pdf`, spreadsheet at `/attendance/attendance.xlsx`) and any
  service year from the first counted meeting on (`listAttendanceServiceYears`).
- **Program line:** when “Show attendance on the program” is on
  (`CongregationSettingKey.ProgrammeShowsAttendance`, off by default), the board's program document carries last
  week's totals (`listLastWeekAttendance`, Monday to Sunday): total only, complete meetings only, “—” otherwise.

## Figures

`attendance/model/attendance-stats.ts` and `attendance-report.ts`:

- A meeting belongs to the month of its local start day; service years run September to August.
- Monthly average = total of complete meetings ÷ their number. A year's average is its total over its meetings, never an
  average of monthly averages. Averages are whole numbers, rounded half up; computations keep full precision.
- “No meeting” weeks are computed (`emptyWeeks`): a week missing from a counted type's run. Nothing is stored for
  them: no meeting is no event.
- The S-88 prints two service years side by side; the spreadsheet has one row per meeting and a monthly summary.

## Meetings created ahead

A daily worker job (`recurring-events`, 01:00 UTC, see [Background Processing](./background-processing.md)) calls
`extendRecurringEvents` for every active, non-suspended congregation. New congregations get their first run when they
are created.

- A type **comes back** through its repetitions (`RecurrenceRule`, several per type). Each repetition in force keeps
  its events created `RECURRING_HORIZON_MONTHS` (2) calendar months ahead, with its weekday, hours and name (the type's
  when it has none), `createdById: null` and `origin = 'job'`. Each occurrence is linked to its
  repetition (an existing event only at the repetition's exact hours, see [Events](./events.md#repetitions)); each
  event is then given its type's schedules (`giveKindSchedules`) as the system, so it stays untouched. A type with
  nothing to give leaves its meetings bare and gives them their schedules once it has some. An event whose schedules
  someone removed is never refilled by the job (`schedulesGivenAt`).
- **High-water mark.** `RecurrenceRule.generatedUntil` (a local day `YYYY-MM-DD`) means “this repetition's events exist,
  or were left out on purpose, up to here”. The job only ever creates after it, so a deleted or passed week never comes
  back. Each repetition plans from its own mark. A new repetition starts marked the day before its first day. Creating
  one event by hand raises no mark; a repetition with no mark yet starts after the last event it has.
- **Locks.** An occurrence is keyed (`@@unique` on the repetition and its day). The job, creating an event by hand and
  moving untouched events lock the type's row first (`lockTemplates`, in id order), so each sees what the others made:
  an event by hand is refused on a day the type already has one, and the job makes no second one beside an event at a
  repetition's exact hours (at other hours it is an event of its own).
  `events/server/recurring-events-race.integration.test.ts` runs the job and a creation together.

### Untouched events

`UNTOUCHED_EVENT` (`events/server/untouched-event-filter.ts`, and `isUntouched` for an event already read): created
by the recurring-events job (`origin` “job”), no attendance, not `changedOnce`, and nothing it holds ever changed by a
person. That last part is a mark the database keeps, `Event.contentChangedAt`, set by a trigger on the tables holding
an event's content (items, who may take them or holds them in a room, schedules and their rooms, answers). Only
untouched events are touched automatically:

- **Moved** when their repetition changes from a date (`changeRepetition`): each goes to the new day of its own week, so
  a deleted week stays deleted; one whose new exact hours already hold an event of the type is deleted. Prepared ones
  move only when asked, and those changed on their own or with counts never do.
- **Re-anchored** when the congregation's time zone changes (`reanchorEmptyMeetings`): same local day, their
  repetition's hours in the new zone.
- **Deleted** with their type (they do not count as “in use”).

Every write asks again that the event be untouched, so one a person changes meanwhile stays where it is.

Separately, a meeting still without a program while its type has one (its program removed, or made before its type
had one) is given its program from its own page with “Create the program” (`createMeetingProgramme`).
“Create a new event” never fills one: a day the type already has an event on is refused, naming it.

The program list shows meetings without a program as “<type name> · No program yet”.

## Meetings added or removed from attendance

A congregation that starts using Unitae during the service year, or that never created some meetings, still needs
their counts. `attendance/server/attendance-meetings.server.ts` lets correctors (`can-correct-attendance`) add and remove
meetings apart from any schedule:

- **Adding** (`addMeeting`): a meeting of a counted type on a day up to today, in the congregation's time zone, from
  1 September 2000 (`FIRST_MEETING_DAY`, checked by the route's schema, not by `addMeeting`). Its hours are the ones given, else those of its type's repetition on that weekday, the one in force that day or
  else the closest in time, as a congregation arriving in Unitae repeats the meetings it already held (`hoursOn`, in
  `events/model/kind-habit.ts`); with no repetition on that weekday, they must be given. It is made with no schedule, takes its type's
  audience and has `origin = 'attendance'`. A program can still be created on its page. A day the type already has a
  meeting on is refused, naming it, as creating an event by hand is (`refuseSecondOnDay`).
- **The job** never creates it again or a second one beside it: it creates only after each repetition's high-water
  mark, and links an unlinked event at a repetition's exact hours as that day's occurrence (`linkOccurrences`), so a
  meeting added for today at its repetition's hours becomes that occurrence. It never moves, re-anchors or gives
  schedules to such a meeting: those only touch its own (`origin = 'job'`).
- **Removing** (`removeMeeting`): deletes a meeting of a counted type with its counts, whoever created it, while it holds
  no schedule. One holding a schedule is refused: its program is deleted first, which removes all its schedules and
  keeps a meeting that has counts (see below). The event and then its counts are locked first, so a count saved at the
  same moment is waited for; the audit row (`EventDeleted`, `from: 'attendance'`) records the meeting's type, day and
  counts.

On the page, correctors get “Add a meeting” in the top bar, and “Add” on each “No meeting” week, which starts
from the day of that week whose repetition, of a type of that kind, is closest in time: held that week first, else
the nearest before or after; else the first such type, on the Monday (`suggestedMeeting`, in
`model/attendance-adding.ts`). Days before the first service year the page shows (before 1 September 2000) are refused. Once added, the page
moves to the meeting's service year and opens it beside the list. “Remove this meeting” is in the “…” menu of the
meeting's panel; a meeting holding a schedule gets a dialog pointing to its page instead.

## Deleting

An event is the meeting: deleting it deletes its counts (cascade). Deleting a **program** never does: `deleteEvent` and
`bulkDeleteEvents` delete an event without counts. An event with counts keeps them: deleting its program removes all its
schedules and their items, and the event stays (audited `ProgrammeRemoved`; a real deletion is `EventDeleted`). The events are locked first, so
a count entered at the same moment is not cascaded away.

## Data transfer

Counts travel in `attendance.ndjson`, keyed to their event, and the type's `attendanceKind` in
`programme-templates.ndjson`. Repetitions travel without their high-water mark (`generatedUntil`): a restored repetition
starts after its last imported event. See [Data Transfer](./data-transfer.md).
