# The midweek meeting workbook

How the app reads the « Vie chrétienne et ministère » workbook (the PDF a congregation downloads every two months) to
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
- ligatures are spelled out, and the section headings' pictogram (a control character) is dropped;
- a weekly page has two columns: a gap wider than two letters' heights splits a line, and a run starting left of the
  page's middle is in the left column.

`readWorkbook` then reads the lines:

- the issue and the language come from the code on the last page (`mwb31.09-F`: 2031, September, French). Without it the
  PDF is not a workbook; another language is refused by name;
- a week starts at its heading (« 1er-7 SEPTEMBRE JÉRÉMIE 4-5 », « 29 SEPTEMBRE – 5 OCTOBRE … »). A heading with the days
  alone carries a week on further in the file (its Christian life printed after the next week); a page without a
  heading carries on the week before it. A page of days (« MARDI 16 SEPTEMBRE », as in the Memorial reading) is not a week;
- a part is a numbered line in sequence (`N. Title (x min)`), its title possibly wrapped over the next lines. Its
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
