# Received speaker lists

How “Update the list” (Meetings › Visiting speakers) reads the PDF a congregation sends, and how to change that reading
without breaking it. What the person sees is in [the product docs](../product/events.md#external-speakers).

Everything below runs in the browser: the PDF is read on the device, and only the corrected rows (and the PDF itself, kept
on the congregation's record) reach the server, through `apply-speaker-list-update.server.ts`.

## The pipeline

```
PDF ──pdf.js──▶ page layouts ──▶ lines in reading order ──▶ speakers + contacts ──▶ rows compared with ours
                (boxes, shapes,      (layout reader)           (parser)               (diff)
                 images)
     └─ pages with no text but a picture, or with drawn text ─▶ picture ─Tesseract─▶ words ─▶ boxes (same reader)
```

| Step | Files | Pure |
|---|---|---|
| Page layout: positioned text boxes, drawn shapes (path boxes, CTM tracked), images painted | `shared/utils/pdf-layout.ts`, `shared/ui/pdf/load-pdfjs.ts` | yes, apart from the pdf.js document |
| Reading order: a bordered table's row merged into one line (row borders = 3+ segments at one height, or one line ≥ 300 pt), cards in two columns split at a white gutter when both sides hold whole people | `features/speakers/model/speaker-list-layout.ts` | yes |
| One line's pieces: name, phones, e-mails, talks; what is not a person's name | `features/speakers/model/speaker-list-line.ts` | yes |
| Speakers and contacts: a speaker starts only on a person's name; contacts from role headings, side by side, signed, after a colon | `features/speakers/model/speaker-list-parse.ts`, `speaker-list-contacts.ts` | yes |
| Comparison with our speakers: names in any word order, a shared unique phone or e-mail asks « the same brother? », missing speakers asked about | `features/speakers/model/speaker-list-diff.ts` | yes |
| The screen's state and the read step | `features/speakers/ui/use-speaker-list-update.ts`, `read-received-list.ts` | no |

The reader never guesses silently: what it cannot settle becomes a tag or a question on the row (**No contact**, a
talk above 200, **Check e-mail**, « the same brother? », **Not on this list**), and nothing is saved before **Save**.

## Reading a page from its picture

`pagesToRecognise` (in `speaker-list-ocr.ts`) picks the pages that need it: a page with no text but an image painted
(a scan; a blank page has neither), or a page whose text is partly drawn as outlines (`hasDrawnText`: rows of
glyph-sized paths with no text, as some PDF printers leave them). A list written as text never loads any of what follows.

`shared/ui/pdf/recognise-pdf-pages.ts` draws each such page with pdf.js at 300 dpi (at most 3,600 px on the long side:
some apps make pages several times A4) and, for a scan only:

- straightens it when tilted by 0.2° or more, up to 3° (`tiltOf`, `straighten` in `shared/utils/image-rules.ts`: the
  tilt at which the ink gathers into the sharpest rows);
- finds its horizontal rules (`horizontalRules`: ink lines of 300 pt or more, crossing lines and specks allowed, a
  slight tilt followed; text, underlines, filled blocks and pale shading are not rules).

Then Tesseract (tesseract.js, French, LSTM-only data) recognises the words. `ocrPageLayout` turns them into the same
`PdfTextBox`es pdf.js gives, so the layout reader and parser read them unchanged:

- each word sits on its line's bottom (an underline stretches an e-mail's own box);
- bullets go: a bullet sign, a doubtful lone sign, or a lone « e »/« o » between a name and a phone or an e-mail (both
  are Portuguese words, so nowhere else);
- « iwpub »/« ijwpub » become « jwpub »;
- a scan is measured as at 300 dpi whatever its page size, and its rules become its shapes, as 1 pt lines;
- a page with text keeps its own shapes.

`readReceivedList` keeps the picture's read only when it reads **more fields** than the text (names, phones, e-mails,
talks: `preferredRead`). A page wrongly taken for drawn therefore keeps its text read, which is better on e-mails than any
picture. If the engine fails, or a step takes more than 30 s, the text read stands with `imageFailed`: the screen says so
and the console keeps the error. `doubtfulEmails` lists the e-mails
the engine was unsure of (confidence < 60), which the screen marks **Check e-mail**.

### The engine's files

The worker, the WebAssembly core and the French data are served by the instance (`?url` imports): the reading calls no
outside server, and `connect-src 'self'` holds. Two traps:

- tesseract.js fetches its language data by name (`<langPath>/fra.traineddata.gz`). The build keeps that file's name,
  in a folder named after its content (`assetFileNames` in `vite.config.ts`). Passing the data in memory instead
  (`{ code, data }`) does not work: tesseract.js 6 initialises with the data as the language's name.
- The worker is loaded from its own file (`workerBlobURL: false`): a blob worker is not covered by `worker-src 'self'`.
  It is a static file, served without a CSP header, so its WebAssembly needs no `'wasm-unsafe-eval'` on the page.

## The test bench

`features/speakers/server/speaker-list-bench.test.ts` reads real lists' layouts, anonymised, and scores each read the
way the person fixing it would count (`tests/helpers/speaker-list-score.ts`): a speaker is right only when every field
is; a wrong name is a missed speaker plus a row to delete. The scores are **pinned** (`BASELINE`): a change that moves
one fails, and the change updates the number, so every change states what it gains or loses. Each fixture is a shape
of list (`SHAPES`, A, B…), never a congregation's name.

It also renders our own list (the PDF we send), reads it back, and reads a recognised picture of it
(`__fixtures__/speaker-lists-ocr/ours.json`, invented data): CI never runs the engine.

### Adding a fixture from a real list

Real lists hold people's names, phones and e-mails. They never enter the repository; only an anonymised fixture does,
once reviewed by a maintainer.

1. Write the list's expected read (`ExpectedRead`) by hand from the PDF, outside the repository.
2. Run the anonymiser on the machine that holds the list, with a fresh secret salt:
   `ANONYMISE_SALT=<secret> tsx scripts/anonymise-speaker-list.ts <list.pdf> <expected.json> <shape> <fixture.json>`.
   It keeps every position, replaces each name, place, phone, e-mail and postcode with an invented value of the same
   shape (the same value always the same within one list), and refuses to write while a replaced value is still
   readable, letter-spaced words included.
3. Before committing, compare the branch's diff with the real list's text (`pdftotext`): no phone, upper-case surname
   or e-mail of it may appear, in the fixture or anywhere else.
4. Delete the expected read, the salt and any extracted text.

Test data in the unit tests is invented from scratch, never adapted from a line of a real list.

### Measuring the picture reading

CI checks the conversion, not the engine. To measure on real lists, run tesseract.js in Node on pages drawn with
`pdftoppm -r 300` outside the repository, convert the words with `ocrPageLayout`, and score them as the bench does.
Compare like with like: a greyscale image (`pdftoppm -gray`) makes coloured headings too pale for the engine, and
poppler draws some marks (bullets) differently from pdf.js in the browser, so confirm on the browser before relying on
a threshold. tesseract.js in Node leaves `fra.traineddata` in the current folder: delete it.
