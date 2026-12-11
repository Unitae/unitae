# Information board

The information board is a digital notice board for sharing documents with congregation members. Think of it as the digital equivalent of the physical bulletin board in the Kingdom Hall. It holds two kinds of item: **PDF documents** that someone uploads, and **live documents** that Unitae builds from its own data (groups, pioneers, the program, events) and keeps up to date.

## Who can see the board

Opening the board requires the **Can view the information board and its documents** permission (`CanViewBoard`). Members without it cannot reach the board, its documents, or the document viewer. The built-in **Publisher** role carries it by default, so every publisher sees the board until an administrator removes it. An administrator can attach or remove it on any role in **Settings › Roles and permissions**, for example to limit the board to elders.

## Rights on the board

The board's rights are six permissions. Each one unlocks a set of actions, and a person may hold any combination of them.

| Permission (English label) | Key | What it allows |
| -------------------------- | --- | -------------- |
| Can view the information board and its documents | `CanViewBoard` | Open the board and read the documents it shows, within each section's visibility |
| Can upload documents, and edit or delete their own | `CanUploadBoardDocuments` | Upload a PDF; edit, replace, delete and restore the earlier versions of the PDFs they uploaded |
| Can approve documents and make them visible | `CanReviewBoardDocuments` | Set when a PDF is visible and whether it is featured; edit or delete any PDF; read who has read each document |
| Can reorder, move and bulk-edit documents | `CanOrganiseBoardDocuments` | Reorder documents, move them between sections, and delete several at once |
| Can create sections and choose which roles see them | `CanConfigureBoardSections` | Create, edit, reorder and delete sections, and their visibility by role |
| Can configure auto-generated board documents | `CanManageDynamicBoardDocuments` | Add, configure, feature and remove live documents |

Details that follow from these:

- **An uploader edits only what they uploaded.** The system records who uploaded each PDF. The uploader of a PDF can edit it, replace its file, see its history and delete it; anyone with the review permission can do all of that to any PDF. Documents from before this record existed can be changed only by reviewers.
- **An uploader's document waits for a reviewer.** It has no visibility window when it is uploaded, so it reads “Not published” until a reviewer decides when it appears. The uploader sees a note saying so.
- **Featuring is a reviewer's choice for PDFs**, and a live-document right for live documents.
- **Reviewers are told when a document is uploaded.** A member who can review board documents receives a notification when someone else uploads one (after a short wait that groups several uploads together).

## Manage the board

Everyone who holds one of the five management rights (every right except viewing) sees a **Manage the board** button on the board. It opens the management list at `/board/documents`. The list shows only the actions the viewer may take:

- **Section** — to create a section (needs the section right)
- **Live document** — to add a live document (needs the live-document right)
- **Upload a PDF** — to upload a document (needs the upload right)

Everyone who holds one of these rights sees every document in the list, with a section filter, a state filter and a search. The actions on each row follow the rights: an uploader can edit only the documents they uploaded. The state filter reads **Shown**, **Scheduled**, **Expired** or **Not published**. Rows can be reordered by dragging them (“Drag a row to change the order”) or with **Move up** and **Move down**; several rows can be selected to move, feature or delete together. Each row's columns are **Document**, **State**, **Read by**, **Updated** and **Actions**.

When there is no section yet, the board shows “Set up your information board” to anyone who may configure sections, with a **Create a section** button. Everyone else sees “There are no documents yet!”.

## Board view

The board page shows every visible document, organised by section. Its header has the title **Information board**, a filter, the **Manage the board** button (for those who hold a right) and a help entry.

### Filter

A two-way control sits in the header: **All**, and **Unread · N** with the number of unread documents. The unread view shows only the unread cards and hides the sections that have none left.

### Featured

Documents marked as featured appear first, under a heading **Featured** with their count. They are shown larger than the others, with the sheet beside the text and a small label saying whether each is a PDF or a live document.

### Sections

Each section is a heading with the number of its documents and, when there are unread ones, an **N unread** tag. Clicking the heading collapses or expands the section. The collapse state is kept in this browser, so sections stay as they were left after a reload.

### Empty states

- **Viewers** with no visible document see “There are no documents yet!”.
- When everything visible has been read, the unread view says **All caught up**, with “New or replaced documents will show up here.”

## Sections

Documents are organised into **sections**: named groups that appear as headings on the board. For example, a congregation might have sections for its branch letters, its program, or its announcements.

- Create as many sections as needed, and reorder them with **Move up** and **Move down**.
- Each section shows how many documents it holds.
- Restrict a section to chosen roles from its form, under **Visibility**. Choose **Everyone**, or **Some roles** and pick them (for example an elders role, or a custom committee role made in Settings). Members who hold none of those roles see neither the section nor its documents. The form warns when the chosen roles would leave out the person saving it.

A section with no role restriction is visible to anyone who holds the board's view right.

**Required permission**: Can create sections and choose which roles see them.

### Deleting a section

Deleting a section that still holds documents asks what happens to them: move them to another section, or **Delete them with it** (their files and history go too, and this cannot be undone).

## Documents

### Uploading a PDF

Upload a PDF to any section. The form asks for:

- **Title** — the name shown on the board. It starts from the file's name, and can be changed.
- **Section** — where the document goes.
- **File** — the PDF itself: “Drop the PDF here, or choose it”, at most 20 MB. A larger file, or one that is not a PDF, is refused with a message saying so; split or re-export the PDF and try again.

Submitting uploads the file and opens the document's edit page.

**Required permission**: Can upload documents, and edit or delete their own (or a review permission).

### Editing and replacing

The edit page holds the title and section, and the file. **Replace the file** swaps in a new PDF. The previous file is kept in the history, so nothing is lost.

For a reviewer, the edit page also holds the **Display** part, which sets when the document is visible and whether it is featured (see below). An uploader sees a note instead, saying that a reviewer decides when it appears.

### History

Every file a document has shown is kept, with its date and the person who uploaded it: the original file and each replacement. The **History** panel lists them as **Version N**, marks the one on the board as **Current**, and offers **Download version N** and **Bring back**. Bringing a version back makes it the current file and adds a new entry to the history. A version whose file is no longer stored cannot be brought back, and the panel says so.

Uploaders reach the history of their own documents; reviewers reach it for every document.

### Visibility

Reviewers set when a PDF or a live document is visible under **Display**:

- **Show** — **Now**, **Not yet** (kept on the board but not shown: it reads “Not published”), or **From a date**. Choose the day it appears: it shows from the start of that day.
- **Take it off on** — a day: it leaves the board at the end of that day. Or **Never take it off**, until someone takes it off.

Documents outside their window are not shown. This lets a reviewer prepare a document and schedule it to appear at the right time.

**Required permission**: Can approve documents and make them visible.

### Featured

A reviewer can feature a document, under **Featured** in the edit form: “At the head of the board, above the sections.” Featured documents appear under the **Featured** heading of the board. In the management list the same action reads **Make featured** (and its reverse). Bulk featuring is available from the selection bar.

**Required permission**: Can approve documents and make them visible (for PDFs); Can manage the board's live documents (for live documents).

### Deleting

A PDF's deletion takes its file, its history and who read it, and cannot be undone. The edit page and the list both ask first.

## Reads

Each document records who has opened it. The **Reads** panel (opened from a row's **More** menu in the management list) is for reviewers:

- It splits the accounts that can see the document into **Not read yet · N** and **Read · N**.
- Its description reads “{read} of {audience}”, with the section name, so a reviewer knows the reach.
- If a document was replaced after someone read it, that reader is marked as having read an earlier version, and the document counts as unread for them again.
- Accounts that have been anonymised appear as “Anonymized user”.

A document's **Read by** column in the list shows the same count. Opening the Reads panel is recorded in the audit log.

## View Tracking

The system tracks which members have viewed each document, so administrators can see the reach of a document without asking members to confirm. Opening a document's viewer records it.

## Viewing a document

Clicking a card opens the document in the viewer. It keeps the sidebar and navigation visible:

- **PDFs** are drawn on the page, with zoom controls, so they read the same on a phone and on a computer.
- A **Download** button saves the file.
- A link returns to the board.

Live documents open in their own viewer, described below. Their **Download as PDF** button produces the printable sheet.

## Live documents

In addition to uploaded PDFs, the board can show **live data** from other Unitae features. These documents are built from the congregation's own records, so they change when the records change. Someone with the live-document right adds them with the **Live document** button, which opens a page of document types to choose from.

A type is offered only when the data for it exists. A type is added once, except for the program, the events list, the rotation schedule and the weekly agenda, which may be added as often as needed, each with its own choices. A live document needs a section, so the page first asks for one. Removing a live document with **Remove from board** takes only its place on the board: the data it shows stays in Unitae, and the document can be added again.

### The seven kinds

1. **Organization chart** (“Organization chart”) — the congregation's responsibilities, post by post. Offered when the organization has been set up. Layouts: **By overseer** (the committee, then each post's services) or **Posts in columns** (the committee's three posts side by side, their services beneath).
2. **Field service groups** (“Field service groups”) — each group with its overseer, its assistant and its publishers. Offered when a group exists. Layouts: **Directory** (two columns of groups), **Columns** (one column per group, landscape) or **Bands** (one band per group, its people across three columns). The overseer and the assistant appear in the group's head only, never again in its list.
3. **Pioneers** (“Pioneers”) — the pioneers, by type. Offered when pioneers are enrolled. Layouts: **Sections** (one per pioneer type) or **Columns** (the types side by side).
4. **Program** (“Program”) — the coming meetings, with their parts and services. Choose the event types to show and, for each, the published schedules. The board shows meetings from the start of the current month, grouped by date; **Show** and **Hide** toggle past meetings. A search (“Find a name…”) finds a person's parts. Only **published** schedules appear: a draft stays hidden until it is published. It has a single layout.
5. **Events list** (“Events list”) — the events of chosen event types, from today on, in date order whatever their type. Each event gives its date, its time when shown, and the answers marked as shown on documents, printed without their question's name. See below.
6. **Rotation schedule** (“Rotation schedule”) — who holds each task of one event type's schedule, week after week. See below.
7. **Weekly agenda** (“Weekly agenda”) — the repetitions of one event type as a grid of weekdays and parts of the day, with the changes to come. See below.

Each kind takes its task names and holder names from the data (the schedule's name, else the event type's name), so the board never names a task the congregation does not use.

### Appearance

Each live document has its own look, chosen on its edit page and applied both on the board and in its PDF:

- **Typeface** — **Atkinson Hyperlegible** (designed for readers with low vision; the default of a new document), **Fira Sans** (plain and compact; the look a document with no stored choice reads with) or **Source Serif 4** (classic, with serifs).
- **Accent colour** — one of nine colours for the labels (overseer, assistant, posts): **Teal**, **Blue**, **Indigo**, **Plum**, **Wine**, **Brick**, **Olive**, **Slate** or **Black**. Each reads at 4.5:1 or better on white and prints as a mid grey in black and white.
- **Layout** — the arrangement described for each kind above. Each document offers its own layouts, the first being the default.
- **Layout options** — curated variants of the same information, never of its text, each with a default. They are listed for each kind below. They are stored with the document, and the sheets read them as they are laid out.

The choices are curated so every combination stays legible pinned up and printed: there is no free colour, size or font.

The edit page previews the document with the choices not yet saved: the **Screen** preview at the width of its column, or **Full size**. The **A4 PDF** preview prints the saved content, with the look chosen in the form.

### Events list

A list of the events of one or more event types, from today on, in date order whatever their type. Each event gives its date (or the first and last day of a multi-day event), its time when shown, and the answers marked as shown on documents.

- **Event types** — one or more types, each once. Every type is offered, even one with no event to come.
- **Up to** — 3, 6 or 12 months from today, or **Every event created**. A new document starts on 12 months.
- **Show the times** — on or off, for documents that do not need them.
- **List shape** — **Automatic** (the default: major headings up to ten printed events, a compact list beyond), **Major headings** (one heading per event, its date beneath; events of the same name and type gather under one heading, each date on its own line, and shared values print once), or **Compact list** (a heading per month, one line per event: date, time, values; a month that continues on the next column or page is marked “(continued)”).
- **Date block** — **Under the title** (the default) or **On the left**, for major headings. A compact list does not show it; its stored choice is kept.
- **Text under the list** — printed once, at the end, its line breaks kept.

The list is laid out at the largest text size, from 12pt down to 9pt, that keeps it on the fewest pages. An entry is never split between pages or columns. Events for some people only are on screen and never on paper; a heading whose events all are for some only does not print. On screen the list is a white sheet, as it prints; on a phone it stacks each date above its values.

### Rotation schedule

One event type and one of its schedules: each row is one event of the type, labelled by its days, and its cells hold who holds each task of the schedule. Nothing is preselected: the form asks for the type. A type with no task schedule is listed greyed out and cannot be chosen; a type with a single task schedule takes it alone, and one with several asks which.

- **Columns** — **One column per task** (each cell naming the person, group or text holding it). **One column per group** is offered only when every task of the schedule is held by groups: each cell then gives the task that group takes that week. Otherwise that choice is greyed out, with the reason.
- **Period** — 3, 6 or 12 months from the first day of the current month; 3 by default.
- **Names** — a person prints as first name and the initial of the last name; two people sharing a first name and an initial print in full. Groups print in capitals. A task nobody holds prints a dash.
- **Markers and text** — a choice answer the type shows is printed in bold beside the row. A text answer is never printed on a row: the text block, printed once under the table, is the only place for instructions.
- **Text block** — printed under the table, once, its line breaks kept.
- **Dates** — **As text** or **As chips**.

The sheet takes the largest text size, from 12 to 9 pt, that keeps it on the fewest A4 portrait pages, with every word inside its column. The current week is highlighted on screen. A phone shows the current week and the weeks after it, one line per task or group, with the holder. On paper the table prints the whole period, with restricted events left out, and an empty group column left out with them.

### Weekly agenda

The grid of an ordinary week, for an event type held as several repetitions, such as a weekly meeting. It has one row per day and, always, four columns for the parts of the day on paper:

- **Morning** — before 11:30
- **Midday** — 11:30 to 13:59
- **Afternoon** — 14:00 to 16:59
- **Evening** — from 17:00

On a phone, the empty parts are hidden. Saturday and Sunday form one row, “Saturday and Sunday”, when they print the same thing; a day with no meeting stays blank. Each repetition sits in its cell with its time, its displayed answers, its format and, for each task of the chosen schedule, who holds it. A repetition with a name and no time takes the row of its day, across the four columns. The grid is built from the repetitions in force today, not from dated events: it describes an ordinary week.

- **Format** — a property of the meeting, **In person**, **Hybrid** or **Videoconference**, set on its repetition and copied to each meeting. It is marked by a filled, half-filled or empty square drawn in the accent, with its word, which stays for black-and-white print. The legend lists the three formats with their meanings, and the parts of the day under it.
- **Holders** — one task alone in its cell prints its holder's name; several tasks print one line each, “Task label: name”. A person is written as first name and initial, with the full name when two people share both. A group is written in capitals; a text as written. An open task is a dash on paper, and **To be filled** on screen for those who may assign it.
- **Changes to come** — **4 weeks** or **8 weeks** (8 by default), under the grid: a repetition that starts, a repetition that ends, a meeting moved or changed in time, format or answers, and a cancelled meeting. Only changes to published meetings are shown.
- **Meetings per group** — when several groups meet in the same slot, a signed-in reader sees the cell of their own group, marked **Your group**. Paper and other readers see one collapsed cell, **By group**. They never see a place, a name or a holder of a meeting that is not for them.
- **Displayed schedule** — the schedule whose duties appear in the cells, and who holds each one. Chosen by the person, with no default: a type with a single duty schedule takes it alone.
- **Text block** — printed under the legend, its line breaks kept.
- **Layout options** — **Empty cells** (white or light grey), **Day column** (plain or band) and **Header** (rule or band).

Which fields appear in a cell is set on the event type, not on the document.

On screen the grid shows from tablet width up. On a phone each day is one line, followed by the one-time changes, the legend and the text block. On paper it prints as a grid with the legend of the parts of the day.

### Printable sheets

Every live document can be downloaded as an A4 PDF from its viewer, with **Download as PDF**, ready to pin on the physical board. Each sheet opens on a masthead with the congregation, the title and the date it was printed, as “Up to date as of {date}”.

- **Groups and pioneers** set their names at the largest size, from 12pt down to 9pt, that keeps the sheet on the fewest pages with every name inside its column. A group taller than a page continues on the next one rather than lose names.
- **Organization chart** sets its text at the largest size, from 12pt down to 9pt, that keeps it on the fewest pages with every name inside its column. The committee's three posts share one name size, so the names line up.
- **Program** prints this month and the next, in the congregation's time zone. A download from a notification's link prints that meeting, wherever it falls. Each part is a hairline row with its duration and its holder in columns, and a meeting never breaks across pages.
- **Events list**, **rotation schedule** and **weekly agenda** set their text at the largest size, from 12pt down to 9pt, that keeps them on the fewest pages.

### Event documents

Three kinds are built from events rather than from the program. Each is made from [event types](events.md#event-types) and their schedules, and each is configured when it is added or edited. They share the same look as the other documents: the screen and the PDF draw the same plan, so they cannot differ.

**What members see.** The events list shows every event of the chosen types that the reader may see, whatever the state of its schedules. The rotation schedule and the weekly agenda show a meeting only through its published schedule: a draft never shows. The audience rules of [Events](events.md#audience) apply to all three: a reader sees what is for them, and paper shows only events for everyone.

### Unread detection

A document is **new** when nobody has opened it yet and it was added within the last 48 hours. It is **updated** when it has changed since the reader last opened it: a PDF's file was replaced, or what a live document shows changed (a publisher added to a group, a program assignment updated). Only what the document shows counts: the field service groups sheet changes when a group is edited, or when someone it lists (its overseer, its assistant, its active publishers) is renamed, joins or leaves it, or becomes or stops being an active publisher. It does not change when a phone number or another detail of a record is edited. A document the reader has not opened reads as unread, with a dot beside its title and its title in bold. Opening it clears the unread mark.

The badge on a card says why it is there: **New** for a document the reader has not yet opened, **Updated** for one that changed since they last opened it. On a phone the badge is replaced by a “New” prefix in the card's text line.

## Permissions summary

| Permission (English label) | What it grants on the board |
| -------------------------- | --------------------------- |
| Can view the information board and its documents | Open the board, its documents and the viewer, within each section's visibility |
| Can upload documents, and edit or delete their own | Everything above, plus upload a PDF, and edit, replace, delete and restore the versions of the PDFs they uploaded. Cannot set when a document is visible or feature it |
| Can approve documents and make them visible | Everything above, plus edit or delete any PDF, set its visibility and whether it is featured, and read the reads of each document |
| Can reorder, move and bulk-edit documents | Reorder, move between sections, and bulk-delete documents |
| Can create sections and choose which roles see them | Create, edit, reorder and delete sections, and their visibility by role |
| Can configure auto-generated board documents | Add, configure, feature and remove live documents |

Whether an uploader counts as the owner of a document depends on the record of the original upload. Documents from before this record existed have none, and only reviewers can change them.

See [Roles and Permissions](roles-and-permissions.md) for the full list of permissions across all features.

## Related

- [Feature Overview](feature-overview.md) — all features at a glance
- [Dashboard](dashboard.md) — the home page, which links to the board's unread documents
- [Events](events.md) — the events the live documents are built from
- [Security](security.md) — how data isolation protects your documents
