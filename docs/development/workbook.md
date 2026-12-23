# The midweek meeting workbook

The code lives in `app/features/workbook/`; workbook paths below are relative to that folder, and files of other features are given
from `app/` (the apply lives in `app/features/events/`, see below).

How the app reads the midweek meeting workbook (« Our Christian Life and Ministry—Meeting Workbook », the PDF a
congregation downloads every two months), keeps what it reads, and pre-fills the midweek programs from it. What is
filled and how the person validates it is in [the product docs](../product/events.md).

## What is kept

`model/workbook.type.ts` is the read workbook: its issue (`2031-09`), its language, and for each week its Monday, its
Bible reading and its numbered parts, each with its section (`treasures`, `ministry`, `living`), its title, its length
and a neutral kind (`talk`, `gems`, `bible-reading`, `demonstration`, `student-talk`, `discussion`,
`congregation-bible-study`, `chairman-talk`). Body text, lessons and songs are not kept.

## The reading

```
PDF ──pdf.js──▶ page layouts ──▶ lines, column by column ──▶ weeks and their parts
                (shared/utils/     (model/workbook-text.ts)      (model/workbook-parse.ts)
                 pdf-layout.ts)
```

`workbookPageText` puts each page's text back together; the workbook's PDF does not draw it as words:

- each word is drawn in kerned pieces: two pieces closer than 0.15 of the letters' height are one word;
- each accent is a glyph of its own, drawn above its letter (« ´E » for « É »); it goes on the letter under it, a
  cedilla on the letter under its left edge, and an accent on a dotless « ı » becomes a plain accented « i »;
- some editions (the Portuguese one) cut a word where an accented letter starts: the piece before ends in a space the
  next piece overlaps, and a cedilla is written into that piece before its c (« ora ¸ » + « cão »). An accent never
  rides a space; that space is dropped unless an accented word of its own follows (« Como é que », « enquanto és »:
  the positions cannot tell them apart, the words can); the cedilla goes back on its c;
- ligatures are spelled out, and the section headings' pictogram (a control character) is dropped;
- a weekly page has two columns: a gap wider than two letters' heights splits a line, and a run starting left of the
  page's middle is in the left column.

`readWorkbook` then reads the lines:

- the issue and the edition come from the code on the last page (`mwb31.09-F`: 2031, September, French). Without it the
  PDF is not a workbook. The editions read are in `model/workbook-languages.ts`: French (`F`), English (`E`) and
  Portuguese of Portugal (`TPO`), each with its month names, week headings (« 1er-7 SEPTEMBRE », « SEPTEMBER 1-7 »,
  « 1 A 7 DE SETEMBRO »), section headings (some wrap over two lines: the first line is matched) and the words that
  tell a part's kind. Another edition is refused by its code. Adding one is adding its vocabulary there, checked on a
  real issue as below;
- a week starts at its heading (« 1er-7 SEPTEMBRE JÉRÉMIE 4-5 », « 29 SEPTEMBRE – 5 OCTOBRE … »). A heading with the days
  alone opens its week and carries the rest: a week can be carried on further in the file (its Christian life printed
  after the next week). A page without a heading carries on the week before it. A page of days (« MARDI 16 SEPTEMBRE »,
  as in the Memorial reading) is not a week;
- a part is a numbered line in sequence (`N. Title (x min)`, « min. » in some editions), its title possibly wrapped over
  the next lines (a word cut with a hyphen at the line's end is joined back). Its kind comes from its section and title,
  and in the ministry section from what follows its length or starts the next line: « Discussion », « Démonstration »,
  « Discours », « Discours par le président » (the chairman's talk, kind `chairman-talk`, which the proposal never takes:
  it is a part of the week, not an item of the program; a read kept before this kind existed still says `talk`);
- a week that does not read cleanly is left out with the reason, never guessed: a gap in its numbers, its sections out
  of order or missing, no congregation Bible study at its end, or a first day that is not a Monday. The reason is one of
  `WorkbookWeekProblem`, and the browser keeps the skipped weeks (see [Storage](#storage)).

## Tests and real workbooks

The workbook is a publication: no real workbook, page or theme enters the repository. The tests draw invented pages
the way the real PDF does (`app/tests/helpers/workbook-pages.ts`: pieces, raised accents, a raised « er », two columns,
a week carried on further), so a reader that only copes with whole words fails them.

To check a real workbook, outside the repository: read its layout with pdf.js in Node (as
`scripts/anonymise-speaker-list.ts` does), run `readWorkbook`, and compare every part's title with `pdftotext`'s
text of the same file.

## Storage

The read workbook is kept per congregation, for its weeks: only what `readWorkbook` returns, never the PDF. The table
is `Workbook` (one row per issue: `issue`, `language`, the `weeks` as read, `unreadWeeks`, the uploading account,
`updatedAt`), with `(congregationId, issue)` unique, so saving an issue again replaces it: its weeks and its unread weeks
both. `unreadWeeks` holds the ISO Mondays (`YYYY-MM-DD`) of the weeks the read skipped (migration
`20261228110000_workbook_unread_weeks`). The most recently saved issue holding a week is the one a meeting's program takes that
week from: the most recently saved one (`findWorkbookWeek`, `workbook.queries.ts`). A week read back from the database
is checked with the week schema; a row that no longer reads is left out and logged. No screen lists or deletes kept
workbooks yet.

The browser reads the PDF (`ui/read-workbook-pdf.ts`), then prepares what it posts (`model/workbook-post.ts`): each week
the week schema refuses moves to the skipped weeks, and the skipped weeks that are Mondays are posted as `unreadWeeks`.
It posts the JSON to `POST /programs/workbook` (`routes/programs/workbook.tsx`). The body is checked by
`schemas/workbook.schema.ts` (issue, language, 1 to 12 weeks, Monday starts, 1 to 20 parts a week with unique numbers,
the section and kind vocabularies, lengths and sizes, up to 60 unread weeks). The server answers `{ ok, issue, weeks }`,
a 400 with the first refused field (logged), or a 403. A drop says where it failed: the PDF is protected, is not a
workbook, the reader failed on it (logged), the connection dropped, or the server refused it. A session that ended is a refusal:
the sign-in redirect is read as forbidden, not followed.

Who may post: whoever may change a program schedule, through `canEditProgrammeSchedules`
(`app/features/events/server/schedule-rights.server.ts`): « Manage », or the responsible role of any program-kind schedule template. Saving
applies nothing: a program changes only when its proposal is validated.

Export and import carry the table as `workbooks.ndjson` (archive 2.44, `unreadWeeks` from 2.47, see
[data transfer](data-transfer.md)); the uploader comes back as the imported account, or empty.

## The proposal and its apply

`Edit the schedule` on a midweek program opens the proposal with `?cahier=1` (the strip's « Fill from the workbook »
and the programs list's link both do). `planWorkbook` (`server/workbook-planning.server.ts`) computes it from the kept
week and the program as it is, in `model/workbook-proposal.ts`:

- the parts are matched by region, in the order of the program: treasures (the talk and the gems), reading, ministry,
  living, then the study. The chairman's talk is in no region: never matched, added, unplaced or counted. A talk kept in
  the ministry section by a read from before the chairman's kind existed is ignored the same way. Each region pairs its
  items and its parts in order, and a part gets the item of its slot: the system type of its kind, or a custom type the
  congregation mapped to that slot;
- a region that has more parts than items gets copies after its last item (ministry and living), or leaves the extra
  parts unplaced for the person to place (treasures, reading, study). In treasures, ministry and living a region with
  more items than parts removes the extra items, and the people on them are asked about (kept or removed). A region with
  no item at all (a ministry whose parts are all untyped or of a custom type) leaves its parts unplaced, candidates being
  the unmapped custom items and the untyped items that sit in a section. An untyped item outside every section, such as
  a song, is never offered: the workbook fills assignments only;
- a placed part always gives the item its topic and length. One with a slot is remembered: an untyped item takes the
  part's type (its template part too), a custom one has its slot saved. One with no slot (a ministry discussion) changes
  no type and takes nobody off, and is asked again next time: typed as a talk, the item would be read as a
  Christian-life talk by the next proposal, which would move that topic onto it and remove the real one;
- the slots of custom types are the setting `workbook.slot-choices`, each slot mapped to a type by its key;
- the proposal is a set of changes, each a fill, a retype, an add or a removal, with the people each one takes a part
  from. What the page shows of it is `proposalViewOf` (`model/workbook-planning-view.ts`): names, never ids.

The person answers each removal (keep or remove) and each unplaced part (the item that receives it, or none). « Validate
the changes » posts the answers with the proposal's fingerprint (`fingerprintOf`): every change as ids and keys (never
names, which depend on the locale), and the week's issue. `applyWorkbookProposal` (`app/features/events/server/apply-workbook-proposal.server.ts`, in events, since it writes the programme):

- takes the per-congregation advisory locks `1_000_007` (applies run one after the other) and `1_000_003` (the reorder
  lock of `reorderPartAssignments`, so a reorder waits for it) before it reads the program. Keys up to `1_000_006`
  are taken across the app (the display board holds `1_000_000` and `1_000_001`);
- recomputes the proposal and refuses it as `stale` when the fingerprint differs, and as `invalid` when two parts land
  on one item or a system type the proposal needs is missing; nothing is written in either case;
- writes the changes in one transaction (`app/features/events/server/workbook-apply-writes.server.ts`), in the order of the proposal, and orders the
  program after the added parts. A part deleted or moved by another editor after the plan was read makes the order
  refuse (`WorkbookProposalChangedError`, a conflict): the transaction rolls back, and the editor answers it as stale;
- marks the program `workbookFilledAt` on every applied outcome, even one with no change, and writes an audit entry.

On a published program the people a removed or retyped part takes from are told, except external speakers, who never
are. The bar names them before the apply; a removal the person keeps tells nobody.

## Unread weeks

A meeting week the read could not make out is listed in `unreadWeeks`. `workbookStatusOf` gives it the status `unread`:
the drop zone stays, with « The workbook could not be read for this week: fill it in by hand. » A readable copy of the
same week in any kept issue wins over the mark. After a drop, the skipped weeks are said in a notice (« 2 weeks could not
be read: 8 and 15 September »), dates in the page's locale.

## The programs list link

`Schedule.workbookFilledAt` (migration `20261228090000_schedule_workbook_filled_at`) is set by `applyWorkbookProposal`
through `markWorkbookFilled` (`app/features/events/server/workbook-apply-writes.server.ts`), on every applied outcome. Stale or hidden outcomes leave
it null.

The programs list offers « Fill from the workbook » (`workbookListLinkOf`, `model/workbook-list-link.ts`) on a midweek
meeting's row when: the meeting is midweek (`isMidweekEvent`), its program schedule is one the reader may change (the
same rule as `changeableScheduleIds` in `app/features/events/server/schedule-changes.server.ts`: « Manage », or the responsible of the schedule's
template; « Assign » alone does not), a kept workbook covers its week, and `workbookFilledAt` is null. `eventsListRows`
reads the covered weeks once (`listWorkbookWeekStarts`) and each row looks its week up in the set, the week read in the
congregation's zone (`workbookWeekStartOf`). The link targets the program's planning page with `?cahier=1`. Archive
2.45 carries `workbookFilledAt` on each schedule.

The switch `EventTemplate.proposesWorkbook` (migration `20261228100000_event_template_proposes_workbook`) is written by
`updateTemplate` with the type's other fields, so its audit entry names it only when it changed. The settings action takes
it only for a midweek kind (`app/features/settings/routes/templates/_template-action.server.ts`), and the form sends it only on a midweek type (a hidden input,
so an unchecked switch reads as « no »). `workbookListLinkOf` answers `validate` (« Workbook to validate », always visible)
instead of `fill` when the type proposes it. Nothing is applied on the switch. Archive 2.46 carries it on each type
(`programme-templates.ndjson`).
