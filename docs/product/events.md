# Events & Programme Management

The events module holds everything on the congregation's calendar: the midweek meeting, the Memorial, a cleaning week, a
field service meeting, a visit. It also holds what each of them is prepared with: the spiritual programme, the duties
(any task the event needs) and who is assigned to each of them.

Unitae calls them **events** in general. Some events are not meetings, so the word “event” is used throughout.

## The words used

| Word | What it is for the congregation |
| --- | --- |
| **Event type** | What a kind of event has in common: its name, its colour, its length, its default times, its custom fields, the schedules it starts with, and the person in charge of it. Examples: _Midweek meeting_, _Cleaning week_, _Memorial_. |
| **Repetition** | A weekly rhythm for an event type: the weekday, the hours and the days it is in force. Each repetition creates one event a week. A field service meeting held eight times a week is one type with eight repetitions. |
| **Event** | One occurrence on the calendar, one day or several. It has its date, its hours, its format, its custom field answers and its audience. |
| **Schedule** | One block of an event's content: the spiritual programme, or a duty schedule (for instance a rota of tasks). Each schedule is a draft or published on its own. |
| **Schedule template** | The model of a schedule: its name, whether it holds a programme or duties, the parts or duties it starts with, and its person in charge. One template can serve several event types. |

Every new congregation starts with the usual types (midweek meeting, weekend meeting, Memorial). The midweek meeting type proposes the workbook, so its meetings propose it when created. Its program starts with the chairman, the prayers, the Treasures talk, Spiritual Gems, the Bible reading, three ministry demonstrations, the Christian life talk and the congregation Bible study; the weekend program with the chairman, the public talk, the Watchtower study and the prayers. The duties are Audio, Video, Stage, the two microphones and the attendant. Other types are added in Settings, as the congregation needs them.

## Event types

Event types are set up in **Settings › Event types**. A type holds:

- **Name and colour.** Renaming a type renames its events on screen. A schedule keeps the name it was given.
- **Length.** Either a time of day, with a start and an end, or one or more whole days, such as a cleaning week from
  Monday to Sunday. A type of several days may have events that overlap.
- **Default times.** Prefilled on new events and repetitions. A type has no weekday and no hours of its own: its
  repetitions hold them.
- **Attendance.** Whether its events are counted in meeting attendance, the counts entered during each meeting. A type
  lasting several days is never counted.
- **Custom fields.** Such as _Place_, _Room_, _Format_ or _Videoconference access_. Each field is short text, long text, a
  choice, a link, a date or a person. A field can be shown on the board's documents, on screen and on paper, for people
  who have no account. A person field names someone without giving them a task.
- **The schedules it starts with.** Each schedule template the type suggests can be marked to be filled in the event
  form itself, such as the holder of a task or the group of a cleaning week. The others are opened from the event's
  page.
- **A default audience.** Copied onto new repetitions and events (see [Audience](#audience)).
- **A person in charge.** Shown in Settings as “Person in charge of the type”. Its holders create the type's events,
  change them and delete them, and manage its repetitions, without any right over the schedules themselves (see
  [Who may do what](#who-may-do-what)).

Changing a type's name, colour or person in charge changes every event of the type at once. Changing its suggested
schedules or its fields only affects the events created afterwards: an event already prepared is never rewritten by a
change to its type.

A type can be deleted only when none of its events has attendance recorded. Deleting it deletes its events, past ones
included, with their schedules and repetitions. The dialog says how many events, past and upcoming, and how many people
will be told that their assignments are cancelled.

## Repetitions

What comes back every week is a **repetition** of its event type. It is set on **Meetings › Recurring events**, grouped by
type, from Monday to Sunday. Each row shows when the repetition takes place, its name (the type's name when it has none),
how many of its events are still to come, and any change that takes over from a date (for instance “19:30 – 21:15 from
8 Dec.”).

A repetition holds:

- its weekday and its hours (none for a type of whole days);
- its name, when its events should not take the type's name;
- the answers to the type's custom fields, copied onto each event;
- who holds each of the type's in-form duties: a person, a publisher group or a text, as the duty allows;
- its audience;
- its format (Not set, In person, Hybrid or Videoconference), copied onto each event it creates;
- the days it is in force: from a first day, and until a last day or with no end.

**Values that turn (“Taking turns”).** A duty's holder or an answer is either **Always** (one value) or **Taking turns**: a
list of values, one per calendar week, Monday to Sunday, in the congregation's zone. Week *k* from the first turn's week
(“First turn on”, by default the repetition's first day) takes turn *k* mod *n*, and the list loops. Several duties
may turn together, each with its own list; “Shift one turn” fills a list from another, one turn behind. A list may mix
groups, people and texts where each duty allows them. An empty turn (a group removed) keeps its place with “Missing
value” until someone picks another; the others do not move.

An absent person whose turn falls on the day an event is created swaps with the next turn for that week: the next one
holds the week, the absent one takes the next one's turn the week after. The swap is kept on the repetition, so
re-running the job or making the event again changes nothing. An absence declared later only shows a warning on the
draft. A list changed from a date (by default the next week) applies to the events not changed by hand; those changed
by hand keep their own values.

**Creating events.** Each repetition creates its events two months ahead, every day, at night (about 01:00 UTC). Each event
is created with the type's schedules and with the repetition's format. A deleted occurrence stays deleted: the job never
recreates it. When an event of the type already exists at the repetition's exact hours on that day, that event is the
occurrence, and no second one is made.

**Changing a repetition.** Changes are made from a date, with the form's “From” field, not through a question on each
event:

- Events that nobody has touched follow the change by themselves, moved to the new weekday within their own week.
- Events that have been prepared are offered for moving, with “Also move the N prepared events”. Those that stay become
  exceptions of the new rule.
- An event someone changed on its own, or one with attendance recorded, never moves.
- The people of published schedules that move each get one e-mail with all their moved assignments.
- A change of format from a date also moves the events from that date that still hold the old repetition format. Events
  that were given their own format keep it.
- The same goes for an answer and for who holds a duty: from a date, an event still holding the repetition's old value
  takes the new one; a value an event holds of its own stays. On the event, “Own to this event · back to …” shows what
  differs from the repetition, and its button puts the repetition's value back.

Changing one event on its own (its time, its place, its format, its assignees) makes it an exception: later changes to the
repetition leave it alone. The event then shows a banner, “Part of “{repetition}””, saying that what is changed there
applies to that event only, with a link to “Edit the recurrence rule”.

**Stopping a repetition.** “Stop…” (or “Change the end…” once it has one) asks for its last day and says what goes and
who is told. The events after that day go with their schedules, prepared ones included. Events changed on their own, with
attendance recorded, or already begun stay. The people of published assignments that are cancelled each get one
“Assignments cancelled” e-mail. A later day, or no end, brings back the weeks after the former end.

A type has no day or hours of its own. A new event or repetition starts from the hours of the type's latest repetition, or
19:00 – 21:00 for a type that has never had one.

## Events

An event is the calendar entry. Events are listed under **Meetings › Events**, by week, with each event's colour bar. The
list is where schedules are prepared and published. The calendar shows the same events in a week grid, through the
“View” switch. Both show every type by default, and the “Types” filter is remembered on the device.

There are three ways to get an event:

1. **From a repetition.** The job creates it, with the type's schedules.
2. **New**, then **Create a new event**. One event of any type, on a chosen day, at its own hours. The form starts from the
   type's latest repetition. A day on which the type already has an event is refused, and the form points to that event.
   An event made by hand is tied to a repetition only when its hours are the repetition's exact hours that day.
3. **New**, then **Other event**. A standalone event with its own name, over a few hours or whole days, and no schedule.

Every event created gets the type's schedules, whichever way it is created. An event without any schedule only exists
when its schedules were removed on purpose, or when its type starts with none. The list then offers **Add a schedule**.

**Format.** Each event has a format: **Not set**, **In person**, **Hybrid** or **Videoconference**. It is copied from its
repetition when the job creates the event, and can be changed on the event alone, which then keeps its own value (see
[Repetitions](#repetitions)).

**Changing an event's type** (**Change the kind**) keeps the schedules chosen. Those that are unticked go, and their
assignees are told. The new type's suggested schedules can be ticked to be added. Moving an event needs the person in
charge of the new type, or the right to manage programmes.

**Deleting an event** deletes its schedules with it, unless attendance was recorded for it. An event with attendance is
never deleted this way: its schedules go, and the event stays with its counts. A message says so. Deleting a single
**schedule** never deletes the event.

**An event has no status.** Only its schedules have one, as described below. An event shows to the people it is for,
whatever the state of its schedules: a meeting whose programme is still a draft still takes place, and its date and hours
are visible.

## Schedules

Each event holds any number of schedules, each its own draft or published block.

- A **programme** holds the spiritual parts: section, track, duration, speaker and reader. Each event has at most one
  programme.
- A **duty schedule** holds duties, such as the services, a rota of tasks, a group's duties or the points of a witnessing
  weekend. An event can hold as many duty schedules as needed, with any names.

**Drafts and published schedules.** A schedule starts as a **draft**, whoever creates it, and a manager or a schedule's
person in charge builds it privately. Publishing a schedule makes it visible to members on the documents that show
schedules, and tells each person assigned on it. The one exception is a duty schedule the repetition job fills entirely
from its in-form duties: it starts published, so the meeting shows to its members at once. A duty left open stays a draft.

- **Publish** on a schedule asks first when some items have nobody yet (“Publish with unfilled slots?”), and then
  publishes it. It is refused, with the reason shown, when the schedule is empty, when the meeting has no program yet
  (its template still expects one), or when someone assigned on it is absent that day. Only its assignees are told: a
  person, the overseer and assistant of a group holding a duty, and nobody else.
- **Publish all** on an event publishes every draft schedule the reader may publish, and says how many it left to others.
- **Withdrawing** a schedule sends it back to draft: it leaves the documents and the members' pages, and nobody is told.

A schedule can be renamed on one event only; its template keeps its name. Its structure (its parts or duties and their
rooms) is changed on its own **Edit the schedule** page, and its day-to-day assignments are made on the event's page.

### Bulk actions on the list

Select events in the list to act on them together. The selection's events are handled one by one, and the result says how
many were left alone.

- **Publish…** publishes the draft schedules of each selected event that the reader may publish. A schedule refused for one
  of the reasons above is skipped, and the preview names it before anything is sent.
- **Withdraw…** sends the published schedules of the selection back to draft. Only those who prepare them see them, and
  nobody is told.
- **S-89 slips** downloads the student assignment slips of the selected midweek meetings in one PDF (see
  [Student assignment slip](#student-assignment-slip-s-89)). Whoever may fill the parts of a published midweek program can
  select its row for it, even without the right to publish.
- **Delete…** deletes the selected events with their schedules and assignments. An event with attendance recorded keeps its
  meeting and its attendance, and loses its programme.

### Filling a midweek programme from the workbook

On **Edit the schedule**, a midweek meeting's programme can be filled from the « Vie chrétienne et ministère »
workbook, for whoever may fill that programme.

- **Drop the workbook** (the two-month « Our Christian Life and Ministry—Meeting Workbook » PDF from jw.org). It is read
  in the browser and only the read content is kept per congregation, never the PDF. Its weeks then serve every meeting
  in them: **Fill from the workbook** needs no file. A new workbook adds its weeks. French, English and Portuguese
  (Portugal) editions are read. A week without a program in the workbook (the Memorial week) leaves the schedule as it
  is. A week the reader could not make out is named after the drop, and its meetings say so until a better copy is
  dropped or the week is filled by hand.
- **The proposal** replaces the parts on the page until it is validated or discarded. Parts are recognised by their
  system type (Talk, Bible Reading, Demonstration, Student talk, Congregation Bible Study) and their order, never by
  name. A section only decides which untyped parts may receive a placed part. A part takes the workbook's title as its
  **subject** and its duration; its **name never changes** (assignment history goes by name). A part the workbook adds
  copies the one before it, with its rooms and allowed roles, and takes the next ordinal name (« 4e partie »). A part it
  drops is removed, asking first when someone holds it. A part whose kind changes (a discussion instead of a student
  demonstration) changes type and loses its assignees. A workbook part with nowhere to go asks which part receives it.
  The part chosen takes the workbook's subject and length. A part with a slot types an untyped part chosen, and the
  template part it was made from (the default template's ministry parts are demonstrations), so the next meetings are
  placed without asking; a custom-typed part chosen has its slot saved. A part with no slot (a ministry discussion)
  changes neither type nor people, and is asked again next time.
  The congregation's other parts (chairman, songs, prayer) never change, and songs are not filled: an untyped part
  outside every section, such as a song, is never offered.
- **Validate the changes** saves it all at once. The program stays as it was (a draft stays a draft); nobody is told,
  except on a published program, where validating asks first and the people removed from a part are told. A proposal
  that changes nothing is validated at once: it only marks the program as filled from the workbook.
- **From the programmes list**: a midweek meeting whose week a kept workbook covers shows **Fill from the workbook** on
  its row (on hover, always visible on touch), until its programme has been filled from the workbook. It opens **Edit
  the schedule** with the proposal asked for; nothing is applied before validation.
- **Proposes the workbook on creation**: a switch on a midweek event type (Settings › Event types), for whoever may
  change the type. Its meetings whose week a kept workbook covers then show **Workbook to validate** on their row,
  always visible, instead of the hover link. Nothing is applied automatically; the programmes created before the switch
  do not change.

## Schedule templates

Schedule templates are set up in **Settings › Schedule templates**. A template is the model of one schedule: its name, its
kind (programme or duties), its parts or duties, and the **person in charge**: a role. Everyone holding that role, whatever
their post, fills and publishes the schedules made from that template, on every event, and changes their parts or duties.
They do not get any right over the event itself, such as its date.

Parts can be held in several rooms at once; see [Rooms](#rooms). A template used by several event types is set up once: a
congregation points its types at the same template, not a copy each time. Changing a template reaches the events created
afterwards only; schedules already made keep their own parts and duties.

## Items: parts and duties

A **part** is one talk, reading or item of the programme. A **duty** is a service or any other task the event needs. Both
are items of a schedule. Each item says who holds it:

- a **person**;
- a **publisher group**, on a duty that allows it. The group's overseer and assistant are told when the duty is published,
  and the group's members see it on their home page and in their calendar feed;
- a **free text**, for another congregation or an outside body. It is shown as written, and tells nobody.

Each part or duty can be limited to the roles allowed to take it, for example “Roles allowed as speaker” set to the
elders for the public talk. The limit is set on the template and can be changed on one event. When the list is empty,
everyone active can be chosen.

## Who may do what

| Permission (English label) or role | What it lets a person do |
| --- | --- |
| “Can view programs and assignments” | See events, programmes and assignments |
| “Can create, edit and delete events” | Create, change and delete events; manage repetitions; see every event, drafts included |
| “Can assign and remove people on parts” | Assign and remove people on parts and duties; see every event, drafts included |
| “Can publish and unpublish programs” | Publish and withdraw schedules on every event; see every event, drafts included |
| “Can create and configure event types and schedule templates” | Create, change and delete event types and schedule templates, and set their persons in charge |
| “Can see when others are unavailable” | Open the managers' absences page and see every congregation absence |
| “Can view meeting attendance: averages, history and exports” | See the attendance pages and exports |
| “Can enter the attendance of the meeting under way, until midnight” | Enter the attendance of the meeting under way |
| “Can correct the attendance of any meeting, at any time; every correction goes to the log” | Correct the attendance of any meeting; every correction is logged |
| “Can view the visiting speakers registry” | See the visiting speakers and their lists |
| “Can add and edit visiting speakers” | Add, change and remove visiting speakers, and update the lists received |
| “Can do anything in the congregation” | Everything, including the rights above |
| Person in charge of a schedule template (a role, set in Settings) | Fill, publish and withdraw the schedules of that template, and change their parts or duties |
| Person in charge of an event type (a role, set in Settings) | Create, change and delete that type's events and manage its repetitions |

The first rows are permissions: each is listed under its English label in [Roles and Permissions](roles-and-permissions.md),
which groups them by category. The last two are roles named in Settings, not permissions.

Each person in charge of a schedule template fills and publishes that template's schedules only, and a schedule's person in
charge has no access to repetitions. A type's person in charge has no right over the schedules of its events. A schedule
template's person in charge has no right over the event itself. Each person in charge holds the role named, whatever their
post. Settings name the roles.

The table shows what each permission gives. A person who holds “Can create, edit and delete events”, “Can assign and
remove people on parts” or “Can publish and unpublish programs” sees every event, drafts included.

## Audience

An event is **for everyone** by default. It can be restricted to an audience made of publisher groups, roles and chosen
people, combined. A type gives the default audience, a repetition carries it, and an event may change it for itself. The
audience is set under “Who for”.

- A type whose attendance is averaged (midweek or weekend) is always for everyone. A type counted apart, or not counted,
  may have an audience.
- A restricted event is seen by the people of its audience, its assignees, the people who prepare programmes, the type's
  person in charge and the person in charge of its schedules' templates. Nobody else sees it: not in lists, the calendar,
  the dashboard, the calendar feed, notifications or search, and its page refuses them.
- Groups and roles are read when someone looks, so moving someone to another group moves the events they see.
- An audience whose groups, roles and people have all gone leaves the event **private**: only its preparers and its
  assignees see it. The event then shows that nobody is left in its audience.
- On the board's printed documents, an event for a group appears for readers who belong to that group, and paper shows
  nothing of it. The agenda shows it as “By group” (see [Display Board](display-board.md#event-documents)).

## What members see, and when

A surface that shows **events** (the events list and calendar, the calendar feed, an event's page, the dashboard's “Events”
card, the “Events list” board document) shows every event the reader may see, whatever the state of its schedules.

A surface that shows **schedules** (the programme and duty documents, the “Rotation schedule” and “Weekly agenda” board
documents, a person's assignments, the reminders on the dashboard) shows an event only through its **published** schedules.
A draft schedule is invisible to members. An event with no published schedule has nothing there.

Attendance is the one exception: the attendance pages and exports, and the dashboard's attendance card, read every event
of a counted type whether or not its schedules are published.

## Calendar and list

- **The list** is where events are prepared: one line per event, with a tag for each schedule the reader may see (empty,
  unfilled, filled, to publish, published). Quick views show what needs preparing: events with a draft or an open duty,
  upcoming events and past ones. Multi-day events sit at the top of their week.
- **The calendar** shows one week, with each event placed by its time and coloured by its type. Multi-day events are a
  band across the top. Where two groups meet in the same slot, their events are shown as one block.

## Rooms

A part can happen in several rooms at the same time, for example a talk in the main room while a second room has its
own. Rooms are declared once on the schedule template and then used by every meeting made from it.

### Declaring rooms

In the **Rooms** panel of a schedule template (see [Schedule templates](settings.md#schedule-templates)):

- Every template has a **main room**. It reads “Main room” until it is given a name, can be renamed, and cannot be
  deleted.
- Adding a room takes its name only. A blank name, a name longer than 80 characters, or a name another room of the
  template already has is refused.
- A room can be moved up or down, and deleted. Deleting a room takes it out of the parts held there: they stay in their
  other rooms, the main room at least. Meetings already created keep their rooms.

### Holding a part in rooms

Each part, template or meeting, says where it happens with **Where**:

- **The whole congregation** (the default): the part is held once, in the main room, for the whole congregation.
- **At the same time in several rooms**: the part is held in the rooms ticked, and always in the main room too. The part keeps its
  name, duration, part type and allowed roles in every room, but each room has its own people: the speaker, and the
  second speaker when the part type has that slot. A two-speaker part held in three rooms needs six people.

A room the template does not have yet is added in the template's Rooms panel. On a single meeting, **Where** can also
create a room for that meeting only.

### On each meeting

- A meeting has the main room and each room its parts are held in. A room of the template that no part uses yet does not
  appear on the meeting.
- A room can be renamed or taken out of one event only, from **Rooms of this event**. Taking a room out cancels the
  assignments in it, and the people assigned are told. The main room is neither renamed nor taken out there.
- Assignments are made room by room. Absences and conflicts are checked for each person in their room.
- A part held in several rooms is shown once on the board and in the programme, with one line per room. Counts (filled
  slots, open parts) count each room's slots separately.
- The e-mail sent to an assigned person names the room when the part is held in several rooms, for example
  “Bible Reading — Room B”.

## Assignments

Programme managers, and the people in charge of a schedule's template, assign publishers to parts and duties for each
event.

### Assignment flow

1. From the event view, click the assign icon next to a part or duty.
2. Select a publisher from the dropdown, or a publisher group or a free text where the duty allows it. Groups are listed
   before people.
3. A **publisher info card** loads, showing:
   - **Profile**: name, role badges (Elder, Ministerial servant), publisher group;
   - **Availability**: a warning if the publisher has an absence overlapping the event;
   - **Same-event load**: a warning if already assigned to another part or duty of the event;
   - **Recent history**: the last five times this publisher was assigned to the same type of part, for rotation tracking.
4. Submit to save the assignment.

For parts with a student or householder format, both a **Speaker** and a **Second speaker** can be assigned.

### Student assignment slip (S-89)

On a published midweek programme, whoever can fill its parts can print the **student assignment slip (S-89)** for a part.
The slip is offered only for a part whose kind allows it (the option “Student assignment slip (S-89)” in its settings), held
by a person (not a publisher group, a free text or a visiting speaker), and numbered in its section. The PDF carries the
student's name, the assistant, the date, the part's number, the room it is given in, and the note to the student. The
file is named after the form (S-89_E).

**S-89 slips** prints several at once, in one PDF: four slips to an A4 sheet at the form's own size, with lines to cut
along, in the order of the meetings and of their programs. It holds the same slips as the one-by-one download, one per
room a person holds for a part held in several rooms. Its name adds the day of the meeting, or the first and last days.

- On a meeting's page, for that meeting; the button shows once it has a slip.
- In the events list, for the events selected (on a computer). Events that are not published midweek meetings, and those
  whose parts the reader can't fill, are left out, and so is a meeting with no student part assigned yet. A selection without a slip says so instead of giving an empty file, and
  60 meetings is the most one PDF takes.

### Conflict detection

- **On assignment**: if the publisher has an absence overlapping the event, the assignment is **blocked** with an error
  message.
- **Afterwards**: if an absence is entered after assignments exist, the affected assignments are flagged with a warning
  badge on the event, and on the dashboard.

## External speakers

Visiting speakers come from **lists**: each nearby congregation sends the list of its public speakers now and then, and
the congregation receives one list per congregation. The page (**Meetings › Visiting speakers**) is organised that way,
with two tabs: **Lists received** and **Our list**.

**Congregations.** A congregation whose list is received is a record of its own: its name, its two contacts (the public
talk coordinator and the coordinator of the body of elders), the date of its latest list, that list's PDF, and notes.
Names are matched ignoring case, accents, spaces and hyphens, so “North Hill” and “NORTH-HILL” are one congregation.

**Speakers.** Each speaker belongs to a congregation and has a name, up to two phones and two e-mails, the numbers of
the talk outlines he can give, and notes. The list groups speakers under their congregation, with their talks, their
last visit here and their next planned one.

**Updating a list.** “Update the list” (computer or tablet) takes the PDF a congregation sent, a table or a plain list,
and reads its text in the browser: names, phones, e-mails, talk numbers, and the two contacts, at its head or signed at
its foot. The page's layout sets the reading order first: a bordered table's row is read as one speaker though its cells
are centred in height, and cards set in two columns are read one column after the other. Only a person's name starts a
speaker, so a letterhead, an address or the letter's date makes no row, and a date, a street number or a scripture
reference counts as no talk. The rows are compared with the speakers already known and tagged **New**, **Changed** (with
the value before), **Back** (a speaker removed until now, who returns to the list), or **Not on this list** when absent
from the new list: the person removes or keeps each of them (all at once if they like), and nothing is saved before
every one is answered. A speaker the list gives no phone or e-mail for is taken as is, marked **No contact**. Names
match in any word order (“LEROY Paul” is “Paul LEROY”). “Coordinateur discours public”, without a preposition, is the
public talk coordinator, and a contact's name and phone may share a line. A name already known in another congregation
asks whether it is the same brother, and so does a new name sharing a phone or an e-mail with one of our speakers
missing from the list, when no one else holds it on either side (a family's shared phone proves nothing); that speaker
is asked about only once the answer is “another brother”. A talk number above 200 is flagged, to check. Nothing is saved
before **Save**, which applies everything at once.

**Scanned and drawn lists.** A page given as a picture (a scan), or with part of its text drawn as outlines (some PDF
printers do so: letter-sized paths where no text is written), is read from its picture instead, in the browser: the
page is drawn at 300 dpi and its words recognised (Tesseract, French), from the instance's own files, so the reading
runs on the device and calls no outside service. A scan is also turned straight when it was left tilted (up to 3°), and
its table borders, lines of 300 pt or more in its picture, mark its rows as a PDF's drawn rules do; a narrower table is
read without them. That read is kept only when it finds more than the text (names, phones, e-mails and talks counted),
so a list written as text is read as before; if the recognition fails or takes too long (30 seconds a step), the text
read stands and the page says that the reading failed, not the PDF. A list read from its picture says so, and an e-mail the recognition doubted, a speaker's or a contact's, is
marked **Check e-mail**. When nothing can be read, the rows are typed by hand; a drawn part the picture did not read is
still flagged. Not read: a page scanned sideways or upside down, and the picture of a scan that carries a text layer of
its own (some scanner apps add one), whose text is read instead. Only PDFs are taken, not photos.

**Removing and deleting.** A speaker no longer on his congregation's list is **removed**: no longer offered when assigning a
part, but his history stays, and a talk already planned stays on its programme, flagged as no longer on the list. A
removed speaker can be put back, or deleted for good: his planned talks are freed, his name and contact details are
erased, and past programmes then read “Visiting speaker · _congregation_”. A congregation can be deleted once no speaker
is left in it.

**Our list.** The other tab, **Our list**, is the list we send. Its candidates are the members of an organigram role an
administrator picks in **Settings › Visiting speakers**. For each brother on it: the talk outline numbers he prepares, a
note for the other congregations, and his shared contact (by default the first phone and e-mail of his record, or another
one, or none). The list is headed by the coordinator and the public talk coordinator. Only the brothers ticked “On our
list” go in the PDF.

The list prints as a PDF in the congregation's language. **Send our list** e-mails it, one message per congregation to its
public talk coordinator, so none sees the others' addresses. The dialog shows exactly what goes out. It can also be
downloaded and sent from one's own mailbox, then marked as sent with “Mark sent…”. **Sent** shows when the list last went
to each congregation, and which are no longer up to date.

When assigning a programme part, typically the public talk, managers pick a speaker from this list, least recently here
first, with his congregation and talk numbers under his name. Visiting speakers do not show up in publisher screens,
statistics or activity reports.

## Absences

Any authenticated member can record their **absences** under **My absences**: periods when they will be unavailable. Each
has a start date and an end date. Absences are not events, and have no publication step: they take effect the moment they
are entered, so conflict detection sees them at once.

Programme managers and anyone holding “Can see when others are unavailable” can see every congregation absence under
**Meetings › Absences**. The page lists them week by week, with a filter “Which absences” (All, or To review, for the
weeks where an assignment falls during an absence), a search by name, and for each assignment in conflict a **Reassign**
action and a link to the event. Absences feed the conflict detection described above, and the dashboard's absence card.

## Calendar feed

Each member can subscribe to their own assignments and absences from any calendar app through a private link. It shows
only the assignments on published schedules, and the events of the audiences the member belongs to. See
[Calendar Feed](calendar-feed.md).

## Permissions

The rights that act on events are listed under “Who may do what”, with their English labels. The table of all permissions
across the app is in [Roles and Permissions](roles-and-permissions.md).

## Related

- [Display Board](display-board.md) — the event documents: Events list, Rotation schedule and Weekly agenda
- [Calendar Feed](calendar-feed.md) — the personal subscription to assignments and absences
- [Notifications](notifications.md) — who is told, and when
- [Publishers](publishers.md) — Absences help programme organizers avoid scheduling absent publishers
- [Feature Overview](feature-overview.md) — See all features at a glance
