# Virtual Display Board

The display board is a digital notice board for sharing documents with congregation members. Think of it as the digital equivalent of the physical bulletin board in the Kingdom Hall.

## Who can see the board

Opening the board requires the **Board Viewer** permission. Members without it cannot reach the board, its documents, or the in-app PDF viewer. By default the built-in Publisher role does not include Board Viewer — an admin attaches it to whichever roles should see the board (typically Publisher, or a more restricted role like Elder).

## Board View

The main board page shows all visible documents organized by section. A page header displays the title and quick-access buttons to the management pages: validators see both the _Manage sections_ and _Manage documents_ buttons; uploaders see only the _Manage documents_ button (their entry point to the upload form).

### Highlighted Section

Documents marked as highlighted appear in a distinct **"Featured"** section at the top of the board. This section has a tinted background with a megaphone icon and a count badge, making featured content immediately visible.

### Collapsible Sections

Each section can be **collapsed or expanded** by clicking its heading. Collapse state is persisted in the browser's localStorage, so sections stay collapsed across page reloads. Each section heading shows:

- **Document count** — An outline badge with the total number of documents
- **Unread count** — A blue info badge showing how many new/unread documents are in the section (only visible when > 0)

### Status Badges

Document cards display a **status badge** on the thumbnail area to communicate freshness. Only one badge is shown at a time, with this priority:

| Priority | Badge     | Style         | Condition                                                                    |
| -------- | --------- | ------------- | ---------------------------------------------------------------------------- |
| 1        | "Updated" | Blue (info)   | PDF has been replaced and the user already viewed a previous version         |
| 2        | "New"     | Solid teal    | Document was created within the last 48 hours and the user has not viewed it |
| 3        | "Unread"  | Outlined teal | Document has not been viewed by the user                                     |

### Document Cards

Each document appears as a card with:

- **Thumbnail** — PDF preview image (generated via background job) or a colored icon for dynamic documents
- **Title** — Semibold for unread documents, medium weight for read ones
- **Relative date** — "2 days ago" for recent items, absolute date for older ones
- **Preview text** — Dynamic documents show a short summary (e.g., "5 groups", "3 pioneers", "Next: Apr 28")

Dynamic document cards use **colored backgrounds per type**: blue for publisher groups, amber for pioneers, teal for programmes.

### Empty States

- **Regular users** see a generic message when no documents are visible
- **Board validators** see a guided setup prompt with a CTA button to create the first section. Empty sections are also shown (with a placeholder message) so validators can see the board structure

## Sections

Documents are organized into **sections** — named folders that group related documents together. For example, you might have sections for "Branch letters", "Programmes", or "Announcements".

- Create as many sections as needed
- Reorder sections to control how they appear on the board
- Each section shows a count of its documents
- Restrict each section to a chosen list of roles when needed (see "Section visibility" below)

**Required permission**: Board Validator or Admin

### Section visibility

Each section can be restricted to specific roles. From the section's edit page, pick the roles allowed to see it — for example, "Elders" or a custom "Service committee" role you've created. Members who don't hold any of those roles see neither the section nor its documents on the board.

By default a section has no role restrictions and is visible to anyone with the Board Viewer permission.

This works with both built-in roles (Elder, Anointed, Publisher, …) and custom roles you've defined in Settings.

## Documents

### Uploading

Upload PDF documents to any section on the board. Each document has:

- **Name** — A display name for the document
- **Section** — Which section the document belongs to
- **File to upload** — The PDF file (must be a real PDF, up to 20 MB)

Larger files are rejected at upload with a clear error message — split or re-export the PDF and try again.

**Required permission**: Board Uploader, Board Validator, or Admin

### File Replacement

Existing documents can have their PDF file replaced from the edit page. The previous file is preserved as a version — see "Version History" below.

### Version History

Every upload is recorded with the date and the person who uploaded it — the original upload as well as later replacements. Open the history from the edit page (clock icon) to download or restore any previous version. Restoring brings back the chosen file as the current one and adds a new entry to the history.

The system uses the original uploader's identity to decide who can later edit or delete a document — see Permissions below.

### Visibility Scheduling

Control when a document appears on the board:

- **Visible from** — The date from which the document is visible
- **Visible until** — The date after which the document is hidden

Documents outside their visibility window are not shown on the board. This lets you prepare documents in advance and schedule them to appear at the right time.

**Required permission**: Board Validator or Admin

### Highlighting

Important documents can be featured on the board using the _Feature this document on the board_ option. Featured documents appear in the "Featured" section at the top of the board with a distinct visual container.

**Required permission**: Board Validator or Admin

## In-App PDF Viewer

Clicking a document opens an in-app viewer page that keeps the sidebar and navigation visible:

- **Desktop / iOS** — Uses the browser's native PDF embed with a clean toolbar-less view
- **Android** — Falls back to an in-app renderer that loads on demand to keep the page lightweight

The viewer includes a back button to the board and a download button. Document viewing is tracked server-side when the page loads.

## View Tracking

The system tracks which members have viewed each document. This gives administrators visibility into document reach without requiring explicit acknowledgment from members.

## Dynamic Documents

In addition to uploaded PDFs, the board can display **live data** from other Unitae features. Board validators add dynamic documents from a catalog via the "Add a dynamic document" button.

Available types (appear only when the related feature has data):

- **Field service groups** — Live list of publisher groups with responsible, deputy, and members
- **Pioneers** — List of publishers registered as regular pioneers, special pioneers, or missionaries
- **Programmes** — Configurable live schedule documents. Each programme document selects which template parts and service roles to show, and how to group them (by date or by template). Multiple programme documents can be created with different configurations. The view shows events from the start of the current month with a clean layout: colored section bars, hairline rows (each part, its duration in a column of its own, its assignee at the right), and per-template content filtering. Only **published** schedules appear — a draft stays hidden until the programme manager publishes it. See [Events](events.md#what-members-see-and-when).
- **Event list** — The events of the chosen event types, from today on, grouped by type. See [Event documents](#event-documents).
- **Rotation schedule** (« Tableau de rotation ») — Who holds each task of one event type's schedule, week after week, from the first of the current month for 3, 6 or 12 months. See [Event documents](#event-documents).
- **Weekly agenda** — The repetitions of one event type, as a grid of weekday and part of the day. See [Event documents](#event-documents).

Dynamic documents support the same visibility, highlighting, ordering, and section placement controls as PDF documents. They appear alongside PDFs in the same sections on the board. On the board view, each dynamic document card shows a **preview summary** (group count, pioneer count, or next event date) to provide context at a glance.

### Appearance

Each dynamic document has its own look, chosen on its edit page and applied both on the board screen and in its PDF:

- **Typeface** — Atkinson Hyperlegible (designed for readers with low vision, the default of a new document), Fira Sans or Source Serif.
- **Accent colour** — one of nine colours for the labels (responsable, adjoint, posts). Each reads at 4.5:1 or better on white and prints as a mid grey in black and white.
- **Layout** — from the document's own list:
  - Field service groups: _directory_ (two columns of groups), _columns_ (one column per group, landscape) or _bands_ (one band per group, its people across three columns). The responsable and the adjoint appear in the group's head only, never again in its list.
  - Organigram: _by overseer_ (the committee, then each post's services) or _posts in columns_ (the committee's three posts side by side, their services beneath).
  - Pioneers: _sections_ (one per pioneer type) or _columns_ (the types side by side).
  - Programmes have a single layout.
  - Event list has two shapes and a date block, chosen by its layout options; table and weekly agenda have a single layout each. Their options are described below.

- **Layout options** — curated variants of the same information, never of its text, each with a default: the agenda has its empty cells (white or light grey), its day column (plain or band) and its header (rule or band); the event list has its shape (automatic, major headings, compact) and its date block (under the title or on the left); the rotation schedule has its dates (as text or as chips). They are stored with the document; the sheets read them as they are laid out.

The choices are curated so every combination stays legible pinned up and printed: there is no free colour, size or font. A document with no stored look reads as Fira Sans, teal and its first layout; a new document starts in Atkinson Hyperlegible.

The form previews the document with the choices not yet saved: the screen at the width of its column, « Voir en grand » for the full width. The PDF tab prints the saved content, with the look chosen in the form.

### Printable sheets

Every dynamic document can be downloaded as an A4 PDF from its viewer ("Télécharger en PDF"), ready to pin on the physical board. Each sheet opens on a masthead with the congregation, the title and the day it was printed (« À jour au … »).

- **Groups and pioneers** set their names in the largest size, from 12pt down to 9pt, that keeps the sheet on the fewest pages with every name inside its column. Six groups of 25 people fit on one page in every typeface and layout. A group taller than a page continues on the next one rather than lose names.
- **Organigram** sets its text at the largest size, from 12pt down to 9pt, that keeps it on the fewest pages with every name inside its column. The committee's three posts share one name size, and their labels reserve the same lines, so the names line up.
- **Programmes** print this month and the next, in the congregation's timezone. A download from a notification's link prints that meeting, wherever it falls. They set their text at the largest size, from 12pt down to 9pt, that keeps them on the fewest pages; each part is a hairline row with its duration and its assignee in columns, and a meeting never breaks across pages.
- **Event list** and **rotation schedule** set their text at the largest size, from 12pt down to 9pt, that keeps them on the fewest pages; the weekly agenda prints on the same masthead, with the text block set under them (see below).

### Event documents

Three documents are built from events rather than from the programme. Each is made from [event types](events.md#event-types)
and their schedules, and each is configured when it is added or edited. They share the same look as the other documents: the
screen and the PDF draw the same plan, so they cannot differ.

**What members see.** The event list shows every event of the chosen types that the reader may see, whatever the state of
its schedules. The table and the weekly agenda show a meeting only through its published schedule: a draft never shows. The
audience rules of [Events](events.md#audience) apply to all three: a reader sees what is for them, and paper shows only
events for everyone.

#### Event list

A list of the events of one or more event types, from today on, in date order whatever their type. Each event gives its
date (or the first and last day of a multi-day event), its time when shown, and the answers marked as shown on documents,
such as _Place_ or _Format_, printed without their question's name. An event with a name of its own is headed by it; an
event that only has its type's name is headed by that.

- **Event types** — one or more types, each once. Every type is offered, even one with no event to come.
- **Up to** — 3, 6 or 12 months from today, or every event already created. A new document starts on 12 months.
- **Show the times** — on or off, for documents that do not need them.
- **List shape** — _Automatic_ (the default: major headings up to ten printed events, a compact list beyond), _Major
  headings_ (one heading per event, its date beneath; events of the same name and type gather under one heading, each
  date on its own line, and shared values print once), or _Compact list_ (a heading per month, one line per event:
  date, time, values; a month that continues on the next column or page says « (suite) »; two columns when that fits
  better).
- **Date block** — under the title (the default) or in a column on the left, for major headings. A compact list does not show it; its stored choice is kept.
- **Text block** — printed once, at the end, its line breaks kept.

The list is laid out at the largest text size, from 12pt down to 9pt, that keeps it on the fewest pages. An entry is never
split between pages or columns. Events for some people only are on screen and never on paper; a heading whose events all
are for some only does not print. On screen the list is a white sheet, as it prints, in the app's typeface and accent; on
a phone it stacks its date above its values.

#### Rotation schedule

The « Tableau de rotation » (type key `table`). One event type and one of its schedules, such as the « cleaning week »
type and its cleaning tasks. Each row is one event of the type, labelled by its days: « 12 – 13 déc. » for a weekend,
« 7 – 13 déc. » for a week, « 28 déc. – 3 janv. » across two months. Its cells hold who holds each task of the schedule.
Nothing is preselected: the form asks for the type. A type with no task schedule is listed greyed out and cannot be
chosen; a type with a single task schedule takes it alone, and one with several asks which.

- **Columns** — one column per task (each cell naming the person, group or text holding it). One column per group is
  offered only when every task of the schedule is held by groups: each cell then gives the task that group takes that
  week. Otherwise its card is greyed, with the reason. A stored « per group » choice that the schedule no longer offers
  prints per task, and the stored choice is kept.
- **Period** — three, six or twelve months from the first day of the current month; three by default. A table saved
  before this choice reads its old period (twelve weeks as three months, a service year as twelve).
- **Names** — a person prints « Prénom N. »; two people sharing a first name and an initial print in full. Groups print
  in capitals. A task nobody holds prints « — ».
- **Markers and text** — a choice answer the type shows is printed in bold beside the row. A text answer is never printed
  on a row: the text block, printed once under the table, is the only place for instructions.
- **Text block** — printed under the table, once, its line breaks kept.
- **Appearance** — the typeface, the accent and the dates (as text or as chips). The sheet takes the largest text size,
  from 12 to 9 pt, that keeps it on the fewest A4 portrait pages, with every word inside its column.

The current week is highlighted on screen. A phone shows the current week and the weeks after it, one line per task or
group, with the holder. On paper the table prints the whole period, restricted events
left out and an empty group column left out with them.

#### Weekly agenda

The grid of an ordinary week, for an event type held as several repetitions, such as the field service meeting. It has a
column per day and, always, four columns per part of the day on paper:

- **Morning** — before 11:30;
- **Midday** — 11:30 to 13:59;
- **Afternoon** — 14:00 to 16:59;
- **Evening** — from 17:00.

On a phone, the empty parts are hidden. Saturday and Sunday form one row, « Saturday and Sunday », when they print the same
thing; a day with no meeting stays blank. Each repetition sits in its cell with its time, its displayed answers (without
labels), its format and, for each task of the chosen schedule, who holds it. A repetition with a name and no time (for example
« Group preaching ») takes the row of its day, across the four columns. The grid is built from the repetitions in force today,
not from dated events: it describes an ordinary week.

- **Format** — a property of the meeting (on site, hybrid, videoconference), set on its repetition and copied to each
  meeting. It is a mark (a filled, half-filled or empty square, drawn in the accent) and its word, which stays for black-and-white
  print. The legend lists the three formats, always, with their meanings, and the day-part line under it.
- **Holders** — one task alone in its cell prints its holder’s name; several tasks print one line each, « Task label: name ».
  A person is written « First N. », with the full name when two people share the first name and initial. A group is written in
  capitals; a text as written. An open task is a dash on paper, « To be filled » on screen for those who may assign it.
- **Changes to come** — 4 or 8 weeks, under the grid: a repetition that starts, a repetition that ends, a meeting moved or
  changed in time, format or answers, and a cancelled meeting. Only changes to published meetings are shown.
- **Meetings per group** — when several groups meet in the same slot, a signed-in reader sees the cell of their own group, marked
  « Your group ». Paper and other readers see one collapsed cell, « By group ». They never see a place, a name or a conductor of
  a meeting that is not for them.
- **Displayed schedule** — the duty schedule whose in-form duties appear in the cells, and who holds each one. Chosen by the
  person, with no default: a type with a single duty schedule takes it alone. The app never names what a task is: the labels
  come from the data (the schedule's name, else the event type's name).
- **Text block** — printed under the legend, its line breaks kept.

Which fields appear in a cell is set on the event type, not on the document.

On screen the grid shows from tablet width up. On a phone each day is one line, followed by the one-time changes, the legend and
the text block. On paper it prints as a grid with the legend of the parts of the day.

### Unread Detection

For PDFs, the unread badge disappears once a member opens the document. For dynamic documents, the badge **reappears when the underlying data changes** — e.g., when a new publisher is added to a group or a programme assignment is updated. This ensures members are notified of fresh content.

**Required permission**: Board Validator or Admin to add/configure. Members with Board Viewer can read them.

## Permissions summary

| Permission      | What it grants on the board                                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Board Viewer    | Open the board, read documents (filtered by section visibility)                                                                                                                                                 |
| Board Uploader  | Everything Viewer grants, plus: upload new documents, and on documents they uploaded — edit title/section/file, delete, view and restore versions. **Cannot** set the visibility window or highlight a document |
| Board Validator | Everything Uploader grants, plus: edit/delete any document, manage sections and their visibility, set the visibility window, highlight, and add/configure dynamic documents                                     |
| Admin           | Everything                                                                                                                                                                                                      |

Whether an uploader counts as the "owner" of a document depends on whether the system has recorded them as the original uploader. Documents that pre-date this tracking have no recorded uploader and can only be edited by validators.

See [Roles and Permissions](roles-and-permissions.md) for the full list of permissions across all features.

## Related

- [Feature Overview](feature-overview.md) — See all features at a glance
- [Dashboard](dashboard.md) — The homepage that links to unread board documents
- [Security](security.md) — How data isolation protects your documents
