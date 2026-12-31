# Display board documents

The board (`/board`) holds two kinds of document: PDFs uploaded by a user, and **dynamic documents** that the app
builds from congregation data (the programme, the organigram, the publisher groups, and so on). This page covers the
dynamic ones and the code that draws them on screen and on paper. The feature lives in `app/features/display-board/`.

## Where things live

| Concern                                         | Location                                                                                                    |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Kinds of document                               | `model/dynamic-document.type.ts` (`DynamicType`)                                                            |
| Appearance: typeface, accent, layout, options   | `model/board-appearance.ts`, validated by `schemas/appearance.schema.ts`                                    |
| Appearance from a preview address               | `model/appearance-override.ts` (`readAppearanceOverride`)                                                   |
| Page geometry, masthead, auto-fit sizes         | `model/sheet-page.ts` (`SHEET_MARGIN`, `MASTHEAD`, `AUTO_FIT_SIZES`)                                        |
| Page-fitting helpers                            | `model/sheet-fit.ts` (`fewestPagesSize`, `countPages`)                                                      |
| Per-sheet planning (rows, pages, text size)     | `model/*-sheet.ts`, `model/*-fit.ts` (for example `programme-fit.ts`, `table-fit.ts`, `week-agenda-sheet.ts`) |
| Data loaded for a document                      | `server/dynamic-documents.server.ts` and the `server/dynamic-documents-*.server.ts` helpers                  |
| Screen views                                    | `ui/dynamic/*View.tsx`, dispatched by `ui/dynamic/DynamicDocumentView.tsx`                                  |
| PDF documents                                   | `ui/dynamic/pdf/*.tsx`, built by `buildBoardSheet` in `ui/dynamic/pdf/board-sheet.tsx`                      |
| Shared PDF page parts and accent                | `ui/dynamic/pdf/board-pdf.tsx`                                                                              |
| PDF fonts and text measurer                     | `server/board-pdf-fonts.server.ts` (`loadBoardPdfTypeface`)                                                 |
| Rendered-PDF cache                              | `server/dynamic-pdf-cache.server.ts`                                                                        |
| "Can this be printed?" rule                     | `model/printable-document.ts` (shared by the viewer's button and the download route)                       |
| Routes                                          | `routes/dynamic/` (`viewer.tsx`, `pdf.tsx`, `preview.tsx`, `edit.tsx`, `new-dynamic.tsx`, `delete.tsx`)      |
| Accent and label utilities                      | `app/tailwind.css` (`board-accent`, `board-accent-band`)                                                    |

## Kinds and layouts

`DynamicType` has seven values. Each offers the layouts listed in `BOARD_LAYOUTS` (the first one is the default) and
the layout options listed in `BOARD_LAYOUT_OPTIONS`:

| Type value         | Layouts (default first)      | Layout options          |
| ------------------ | ---------------------------- | ----------------------- |
| `publisher-groups` | `directory`, `columns`, `bands` | none                 |
| `pioneers`         | `sections`, `columns`        | none                    |
| `programme`        | `list`                       | none                    |
| `organigram`       | `leader`, `chart`            | none                    |
| `events-list`      | `list`                       | `shape`, `dateBlock`    |
| `table`            | `table`                      | `dates`                 |
| `week`             | `grid`                       | `emptyCells`, `dayColumn`, `header` |

An appearance is `typeface` (`fira`, `atkinson`, `serif`), `accent` (one of nine), `layout`, and `options`. The
choices are deliberately short lists checked on paper: layout options change how a sheet is arranged, never what it
says. The sheets read a missing or unknown option as its value in `LAYOUT_OPTION_DEFAULTS`, and a document keeps only
the options its type offers. A new document starts from `defaultAppearance` / `newDocumentAppearance`; a stored
appearance that leaves a choice out reads the older default (`defaultAppearance`, Fira Sans).

To add a layout option: add its values to `LAYOUT_OPTION_CHOICES` and its default to `LAYOUT_OPTION_DEFAULTS`, offer
it from `BOARD_LAYOUT_OPTIONS` for the types that use it, then read it in the sheets and the screen views.

## How a sheet's text size is chosen (fit)

Sheets that fit themselves do not have a fixed text size. They measure each candidate size with their own planner and
keep the best one:

- `AUTO_FIT_SIZES` (`model/sheet-page.ts`) lists the candidates, largest first: 12, 11.5, 11, 10.5, 10, 9.5 and 9 pt.
  The smallest is the floor the user allowed.
- `countPages(rowHeights, firstPageHeight, pageHeight)` (`model/sheet-fit.ts`) counts the pages the rows take when each
  row is kept whole. The first page can be shorter, because it carries the masthead.
- `fewestPagesSize(pagesAt, sizes)` returns the largest size at which the sheet takes the fewest pages. Every size is
  measured, not only the smallest, because a smaller text can wrap less and still lose no page. Ties go to the larger
  size.

The planner and the drawn sheet must agree on the page. Both take the page from `sheet-page.ts` (`SHEET_MARGIN`,
`MASTHEAD`, `sheetContentBox`) and measure text with the same typeface measurer (`loadBoardPdfTypeface`). `SAFE_FILL`
(0.97) keeps a little room for the estimate's rounding. Tests for the helpers are in `model/sheet-fit.test.ts`; tests
that render each sheet and check its pages are the `ui/dynamic/pdf/render-gate.*.test.ts` files.

## Screen view and PDF document

Both draw the same document data, but they are separate components:

- **Screen view**: React components in `ui/dynamic/`, styled with Tailwind. `DynamicDocumentView` picks the view for
  the document's type and layout. The viewer route (`routes/dynamic/viewer.tsx`) and the form's preview use it.
- **PDF document**: `@react-pdf/renderer` components in `ui/dynamic/pdf/`. `buildBoardSheet` switches on the type, loads
  the typeface measurer, and returns the document element. Its route is `routes/dynamic/pdf.tsx`, which renders through
  `renderDynamicPdf` (the cache) and `renderPdfResponse` (`shared/infra/pdf.server.ts`).

Differences to keep in mind when changing a sheet:

- react-pdf does not run CSS. Styles are `StyleSheet.create` objects, and fonts come from `board-pdf.tsx` and the
  server font registration, not from the web fonts in `ui/dynamic/board-web-fonts.css` (the `@fontsource` packages, served by
  the instance).
- The PDF is the reference sheet: the screen view follows it, and the Tailwind print rules (`app/tailwind.css`) make
  the screen print like paper. Printed sheets have no dark mode.
- A document is printable only when it has something to print (`isPrintableDynamicDocument`). An empty document would
  produce a blank page, so the viewer's PDF button and the download route apply the same rule.
- Words are never hyphenated in a PDF sheet (see the note at the top of `board-pdf.tsx`).

Adding a type touches several `switch` or `Record<DynamicType, …>` places (the route's `FALLBACK_FILENAMES`,
`buildBoardSheet`, `DynamicDocumentView`, `isPrintableDynamicDocument`), and the type checker reports each one.

## Previewing

- **Form preview (screen)**: the document form posts its choices to `PREVIEW_PATH` (`/board/dynamic/preview`,
  `ui/forms/use-live-preview.ts`). The action in `routes/dynamic/preview.tsx` requires
  `CanManageDynamicBoardDocuments`, reads today's data for those choices through `previewForForm`, and answers without
  saving. The result is shown by `AppearancePreview` with `DynamicDocumentView`.
- **Form preview (PDF)**: `AppearancePreview` loads the document's PDF route with the unsaved appearance in the query
  string (`appearanceParams`). `pdf.tsx` reads it with `readAppearanceOverride`, so a preview shows typeface, accent and
  options before they are saved. A new document has no id; the preview then works from the form alone.
- **Saved document**: `/board/dynamic/:id/viewer` is the screen view, `/board/dynamic/:id/pdf` the PDF.
- **Tests**: `ui/dynamic/pdf/__fixtures__/` holds sample sheet data and a render helper used by the render-gate tests.

Rendered PDFs are cached by their inputs (`dynamicPdfCacheKey`) within `DYNAMIC_PDF_CACHE_LIMITS`; `clearDynamicPdfCache()` empties the cache.

## The accent colour

- The accent is one of `BOARD_ACCENTS` (`teal`, `blue`, `indigo`, `plum`, `wine`, `brick`, `olive`, `slate`, `black`),
  stored as `appearance.accent`. The hex values are in `BOARD_ACCENT_COLOR` in `model/board-appearance.ts`.
- The vetted values read at 4.5:1 or better on white and still print lighter than black text. A new accent must pass
  the same bar, because the labels must stay labels on a black-and-white office printer.
- **Screen**: the viewer and the form preview set `--board-accent` and the font family on the sheet root
  (`[data-board-sheet]`, see `routes/dynamic/viewer.tsx` and `ui/forms/AppearancePreview.tsx`).
- **CSS** (`app/tailwind.css`):
  - `board-accent` sets `color: var(--board-accent, var(--color-primary))`. In dark mode it mixes the accent toward white,
    so the vetted dark values stay readable on a dark screen.
  - `board-accent-band` sets the same colour as a background, with white text. The week agenda uses it for its header and
    day column when the `header` or `dayColumn` option is `band`.
  - In print with a dark theme, `.dark [data-board-print] .board-accent` keeps the accent on the paper.
- **PDF**: `buildBoardSheet` passes `accentColor` to the sheet, which provides it through `AccentContext` in
  `board-pdf.tsx`. The label components read it with `useAccentColor()`.
- Components use these classes rather than their own colours: for example `className="board-accent"` on labels in
  `OrganigramView.tsx` and `WeekAgendaView.tsx`.

## Checks before a change lands

- `pnpm test:unit` runs the unit tests next to the planners and the fit helpers (`model/*.test.ts`).
- The render-gate tests (`ui/dynamic/pdf/render-gate.*.test.ts`) render each sheet and check its pages.
- For a visual check, open the document's viewer and its PDF in the browser, and compare the screen with the PDF in
  both themes and in black and white.
