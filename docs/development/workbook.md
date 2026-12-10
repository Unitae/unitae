# The midweek meeting workbook

How the app reads the midweek meeting workbook (« Vie chrétienne et ministère », the PDF a congregation downloads every two months) to
pre-fill its midweek programmes. This page covers the reading; what is filled and how the person validates it is in
[the product docs](../product/events.md).

## What is kept

`model/workbook.type.ts` is the read workbook: its issue (`2031-09`), its language, and for each week its Monday, its
Bible reading and its numbered parts, each with its section (`treasures`, `ministry`, `living`), its title, its length
and a neutral kind (`talk`, `gems`, `bible-reading`, `demonstration`, `student-talk`, `discussion`,
`congregation-bible-study`). Body text, lessons and songs are not kept.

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
  alone carries a week on further in the file (its Christian life printed after the next week); a page without a
  heading carries on the week before it. A page of days (« MARDI 16 SEPTEMBRE », as in the Memorial reading) is not a week;
- a part is a numbered line in sequence (`N. Title (x min)`, « min. » in some editions), its title possibly wrapped over the next lines (a word cut with a hyphen at the line's end is joined back). Its
  kind comes from its section and title, and in the ministry section from what follows its length or starts the next
  line: « Discussion », « Démonstration », « Discours », « Discours par le président » (the chairman's talk);
- a week that does not read cleanly is left out with the reason, never guessed: a gap in its numbers, its sections
  out of order or missing, no congregation Bible study at its end, or a first day that is not a Monday.

## Tests and real workbooks

The workbook is a publication: no real workbook, page or theme enters the repository. The tests draw invented pages
the way the real PDF does (`tests/helpers/workbook-pages.ts`: pieces, raised accents, a raised « er », two columns,
a week carried on further), so a reader that only copes with whole words fails them.

To check a real workbook, outside the repository: read its layout with pdf.js in Node (as
`scripts/anonymise-speaker-list.ts` does), run `readWorkbook`, and compare every part's title with `pdftotext`'s
text of the same file.

## Storage

The read workbook is kept per congregation, for its weeks: only what `readWorkbook` returns, never the PDF. The table
is `Workbook` (one row per issue: `issue`, `language`, the `weeks` as read, the uploading account, `updatedAt`), with
`(congregationId, issue)` unique, so saving an issue again replaces it. The newest issue holding a week is the one a
meeting's programme takes that week from (`findWorkbookWeek`, `workbook.queries.ts`). No screen lists or deletes kept
workbooks yet.

The browser reads the PDF (`ui/read-workbook-pdf.ts`) and posts the JSON to `POST /programs/workbook`
(`routes/programs/workbook.tsx`). The body is checked by `schemas/workbook.schema.ts` (issue, language, 1 to 12 weeks, a
Monday start, 1 to 20 parts a week, the section and kind vocabularies, lengths and sizes). The server answers
`{ ok, issue, weeks }`, a 400 with the first refused field, or a 403.

Who may post: whoever may edit a midweek programme schedule, through `canEditProgrammeSchedules`
(`server/schedule-rights.server.ts`): « Gérer », or the responsible role of a programme-kind schedule template. Nothing
is applied to a programme by saving: filling the programmes from the kept weeks is a later step.

Export and import carry the table as `workbooks.ndjson` (archive 2.44, see [data transfer](data-transfer.md)); the
uploader comes back as the imported account, or empty.

## The programmes list link

`Schedule.workbookFilledAt` (migration `20261228090000_schedule_workbook_filled_at`) is set by `applyWorkbookProposal` on every applied outcome, through `markWorkbookFilled` (`workbook-apply-writes.server.ts`), even when the proposal changes nothing. Stale or hidden outcomes leave it null.

The programmes list offers « Remplir avec le cahier » (`workbookListLinkOf`, `model/workbook-list-link.ts`) on a midweek meeting's row when: the meeting is midweek (`isMidweekEvent`), its programme schedule is one the reader may fill (`canAssignParts`, the same rule as `canFillSchedule` for parts), a kept workbook covers its week, and `workbookFilledAt` is null. `eventsListRows` reads the covered weeks once (`listWorkbookWeekStarts`) and each row looks its week up in the set, the week read in the congregation's zone (`workbookWeekStartOf`). The link targets the programme's planning page with `?cahier=1`. Archive 2.45 carries `workbookFilledAt` on each schedule.

The switch `EventTemplate.proposesWorkbook` (migration `20261228100000_event_template_proposes_workbook`) is written by `updateTemplate` with the type's other fields, so its audit entry names it only when it changed. The settings action takes it only for a midweek kind (`_template-action.server.ts`), and the form sends it only on a midweek type (a hidden input, so an unchecked switch reads as « no »). `workbookListLinkOf` answers `validate` (« Cahier à valider », always visible) instead of `fill` when the type proposes it. Nothing is applied on the switch. Archive 2.46 carries it on each type (`programme-templates.ndjson`).
