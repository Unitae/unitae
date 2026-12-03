# Events & Programme Management

The events module manages congregation meeting programmes, event scheduling, and personal availability tracking.

## Programme Templates

Programme templates define the recurring structure of meetings. Each template contains:

- **Name** — The template name (e.g., "Midweek meeting")
- **Recurring events** — Its repetitions hold its weekday and hours (see [Repetitions](#repetitions)); a template without any is one-off, like the Memorial
- **Event type** — An optional event kind (see [Event Kinds](#event-kinds)) automatically applied to all events generated from this template
- **Parts** — Ordered list of programme parts (spiritual content), each with a name, section grouping, order, optional duration, and a variable flag
- **Rooms** — Optional places where parts happen at the same time (e.g., an adult class in the main hall while children meet in a second room). Rooms are declared once on the template, and each part says where it happens. See [Rooms](#rooms)
- **Service roles** — Service attributions needed during the event (Sound, Stage, Welcome, Cleaning)
- **Manager** — An optional user designated as manager for this template's programmes

Three default templates are shipped with every congregation:

1. **Midweek meeting** (Tuesday) — 12 parts covering Spiritual gems, Apply yourself to the field ministry, and Living as Christians
2. **Weekend meeting** (Saturday) — 5 parts: public talk, Watchtower study, songs and prayers
3. **Memorial** (non-recurring) — 5 parts: memorial talk, prayers over emblems

Templates are managed in **Settings > Programme templates**. Admins can create new templates, duplicate existing ones, and edit their structure.

## Events

Events are concrete occurrences on the congregation calendar. They can be created in three ways:

1. **On their own** — The events of a recurring kind are created two months ahead by the daily job, with the kind's schedules.
2. **« Créer un nouvel évènement »** — Creates one event of any kind on a chosen day, with the kind's schedules. Its hours are those of the kind's latest repetition (19:00–21:00 with none), or its last day the kind's for whole days; they can be changed.
3. **« Autre évènement »** — Creates a standalone event on the same page, with its own name, over a few hours or whole days, and no schedule.

Each event has:

- **Name** — The event title (inherited from template or custom)
- **Event type** — An optional kind that controls the color accent shown in the programme list
- **Date, start, end** — Date and time range (editable after creation)
- **Spiritual program** — Ordered list of parts with speaker/reader assignments and topics
- **Services** — List of service role assignments. Each goes to a person, and where its template or the event's schedule allows it (« Peut aussi être confié à ») to a publisher group or to a free text: a group's overseer and assistant are told when it is published and its members see it on their home page and in their calendar; a text is shown as written and tells nobody

Events are accessible at **Évènements** in the sidebar. The list is grouped by week, with each week showing a header and all events for that week. Events planned several months ahead are visible. Each event card shows a left color bar matching its kind for quick visual identification.

Bulk deletion is available: select multiple events using the per-week or global checkboxes, then confirm deletion via the bulk action bar.

### Draft and released events

Every new programme event is created as a **draft** so programme organizers can build a schedule privately before announcing it. Draft events carry a **Brouillon** badge on the programme list and behave like an in-progress document: only people with programme edit access can see them.

While an event is draft:

- It does **not** appear on the display board or in publishers' personal calendar feeds
- It is **not** listed on the dashboard "Next meeting" card or in day-off conflict warnings (that card only ever shows events whose type is counted in attendance: midweek, weekend or counted separately)
- It does **not** trigger any assignment email — publishers assigned to a draft event are notified only when the event is released
- Absences overlapping the draft are still detected and flagged with a **Conflit** badge on the programme list, so managers can resolve them before publishing

**Releasing** an event flips it to public: the badge is dropped, the event appears everywhere it should, and assignment notifications are sent to every current assignee. Notifications are held for 30 minutes as a safety net — a manager who releases by mistake can un-release inside that window and pending emails are cancelled.

Release is **blocked** when the event has unresolved absence conflicts. A toast lists how many parts and services are blocking; resolve the conflicts (reassign, or update the absence) and try again.

**Un-releasing** an event returns it to draft: it disappears from the board, calendar feeds, and dashboard cards, and any not-yet-sent assignment email is cancelled. Publishers who already received the notification before un-release keep it — Unitae doesn't send a follow-up "never mind" email.

Absences are not events and have no release workflow: they take effect the moment they are declared, so conflict detection sees them at once.

Release and un-release are available:

- **Per event** — from the event detail page's primary action, or from the row action menu on the programme list
- **In bulk** — from the sticky action bar on the programme list, once at least one draft (or one released, for un-release) is selected

Every release, un-release, and deletion is recorded in the audit log with the actor and event ID.

### Event Structure Editing

Each event's structure (parts and service roles) can be edited independently from its template:

- **Add/remove parts** — Custom parts can be added to any event, even template-based ones. Custom parts can also be held in several **rooms** at once, as template parts can (see [Rooms](#rooms))
- **Add/remove service roles** — Same flexibility for service attributions
- **Change the kind** — « Changer le type » moves a meeting to another kind: the schedules kept stay as they are, the ones unticked go with their assignments, and the new kind's suggestions can be added

Parts and service roles are stored inline on each event (with name, section, order, duration), so editing one event's structure does not affect the template or other events.

## Rooms

A part can happen in several rooms at the same time, for example a talk in the main hall while a second room has its own. Rooms are declared once on the programme template and are then used by every meeting made from it.

### Declaring rooms

In the **Salles** panel of a programme template (see [Schedule templates](settings.md#schedule-templates)):

- Every template has a **main room**. It reads « Salle principale » until it is given a name, can be renamed, and cannot be deleted.
- Adding a room takes its name only. A blank name, a name longer than 80 characters, or a name another room of the template already reads is refused.
- A room can be moved up or down, and deleted. Deleting a room takes it out of the parts held there: they stay in their other rooms, the main room at least. Meetings already created keep their rooms.

### Holding a part in rooms

Each part, template or meeting, says where it happens with **Où**:

- **Toute l’assemblée** (the default): the part is held once, in the main room, for the whole congregation.
- **En même temps dans plusieurs salles**: the part is held in the rooms ticked, and always in the main room too. The part keeps its name, duration, part type and allowed roles in every room, but each room has its own people: the speaker, and the second speaker when the part type has that slot. A two-speaker part held in three rooms needs six people.

A room the template does not have yet is added in the template's Salles panel. On a single meeting, **Où** can also create a room for that meeting only.

### On each meeting

- A meeting has the main room and each room its parts are held in. A room of the template that no part uses yet does not appear on the meeting.
- A room can be renamed or taken out of one meeting only, from **Salles de cette réunion**. Taking a room out cancels the assignments in it, and the people assigned are told. The main room is neither renamed nor taken out there.
- Assignments are made room by room. Absences and conflicts are checked for each person in their room.
- A part held in several rooms is shown once on the board and in the programme, with one line per room. Counts (filled slots, open parts) count each room's slots separately.
- The e-mail sent to an assigned person names the room when the part is held in several rooms, for example « Lecture de la Bible — Salle B ».

## Event Kinds

Event kinds are congregation-defined categories used to visually distinguish events in the programme list. Each kind has a name and a color.

- A **color bar** on the left edge of each event card reflects its kind
- Kinds are optional — events with no kind show no color bar

Kinds can be assigned to events in two ways:
- **On the template** — all events generated from that template inherit the kind automatically
- **On individual events** — can be set or changed on the event edit page

Event kinds are managed by admins at **Settings > Congregation settings > Event types**.

## Repetitions

What comes back every week is a **repetition** of its event kind: its weekday, its hours, the days it is in force and, optionally, a name for its events. Each repetition creates its events two months ahead (a background job), each with its kind's schedules.

The **Réunions → Évènements récurrents** page (« récurrences » in the French UI, D56's repetitions) lists them grouped by kind, each kind's from Monday to Sunday: when each one takes place, its name (the kind's when it names none), how many of its events are upcoming (on a wide enough screen, and always in the panel), and its change to come when another repetition takes over from it on a date (« 19:30 – 21:15 à partir du 8 déc. »). A search finds a repetition by its name, or every repetition of a kind by the kind's name, a filter keeps chosen kinds, and ended repetitions show on request, the switch staying when none is in force. A row opens the repetition in a side panel (from 1280 px; a sheet on a smaller screen): since and until when it is in force, its name, its upcoming events and those changed on their own.

Programme managers see every kind's repetitions, an event kind's responsible those of their kinds; a schedule's responsible has no access. « Nouvelle règle de récurrence » creates one: its kind, then its weekday, hours (none for a kind of whole days), first and last day, a name for its events, its answers to its kind's questions and the people of its kind's in-form duties. The job copies those onto each event it creates, as the system; a duties schedule they fill entirely starts published and tells nobody (D68, D72), while each person the repetition names is told once, by the assignment e-mail, when it is saved. « Modifier » in the panel changes its weekday, hours, name, answers and people from a date on (« À partir du »), listing beside the form what each coming event will do: untouched ones follow in their own week, prepared ones that would move only when « Déplacer aussi les N évènements préparés » is ticked, those changed on their own or with counts never; what an event holds of its own it keeps. The people of published schedules it moves get one e-mail each with all their assignments (D67, D76). « Arrêter… » in the panel (« Changer la fin… » once it has an end) asks for its last day and says what goes, what stays and how many people are told: the events after it go with their schedules, prepared ones too, those changed on their own, with counts or begun stay, and a change to come ends with it; the people of published schedules that go get one e-mail each, with their dates (D78). A later day, or « Sans fin », brings the weeks after its former end back. A kind has no day or hours of its own (D77): Réglages says which repetitions it has, and a new event or repetition starts from its latest one's hours. An event a person renames or moves is changed on its own (D21).

## Assignments

Programme managers assign publishers to parts and service roles for each event.

### Assignment flow

1. From the event view, click the assign icon next to a part or service role
2. Select a publisher from the dropdown
3. A **publisher info card** loads dynamically, showing:
   - **Profile** — Name, role badges (Elder, Ministerial servant), publisher group
   - **Availability** — Warning if the publisher has a day-off overlapping this event
   - **Same-event load** — Warning if already assigned to another part or service on this event
   - **Recent history** — Last 5 times this publisher was assigned to the same type of part (for rotation tracking)
4. Submit to save the assignment

For parts with a student/householder format (ministry school), both a **Speaker** and a **Reader** can be assigned.

### Restricting who can be assigned

Each programme part and service role can be limited to a chosen list of roles — for example, "only Elders are eligible to give the public talk", or "only baptized publishers can read on the platform". Set the allowed roles on the template (so every event generated from that template inherits the restriction) or override them on a single event when needed.

When the allowed-roles list is empty, the system defaults to all active publishers. The assignment dropdown only shows people who match.

This works with built-in roles (Publisher, Baptized, Elder, …) and with any custom roles you've created in Settings.

### Conflict detection

- **On assignment**: if the publisher has a day-off overlapping the event, the assignment is **blocked** with an error message
- **Retroactive**: if a day-off is created after assignments exist, affected assignments are flagged with a warning badge on the event view

## Days Off

Any authenticated member can record their **days off** — periods when they will be unavailable.

- **Start date** — First day of absence
- **End date** — Last day of absence

Days off feed into the programme conflict detection system. When a day-off is created or deleted, conflict flags on existing programme assignments are automatically updated.

Programme managers can see all congregation absences at **Réunions > Absences**.

## Personal Calendar Feed

Each member can subscribe to their own programme assignments and absences from any calendar app (Apple Calendar, Google Calendar, Outlook…) via a private link managed in **Profile → My calendar**. See [Calendar Feed](calendar-feed.md) for the full description.

## External Speakers

Visiting speakers come from **lists**: each nearby congregation sends the list of its public speakers now and then, and the congregation receives one list per congregation. The page (**Programmes → Orateurs extérieurs**) is organised that way.

**Congregations.** A congregation whose list is received is a record of its own: its name, its two contacts (the public talk coordinator, _responsable des discours_, and the coordinator of the body of elders), the date of its latest list, that list's PDF, and notes. Names are matched ignoring case, accents, spaces and hyphens, so « Montreuil-Est » and « MONTREUIL EST » are one congregation.

**Speakers.** Each speaker belongs to a congregation and has a name, up to two phones and two e-mails (at least one of the four), the numbers of the talk outlines he can give (numbers only: titles belong to their publisher), and notes. The list groups speakers under their congregation, with their talks, their last visit here and their next planned one; a row opens the speaker in a side panel (beside the list from 1280 px, in a sheet below) with his contact details and every visit. A congregation's name opens the congregation the same way.

**Updating a list.** « Mettre à jour la liste » (computer or tablet) takes the PDF a congregation sent — a table or a plain list — and reads its text in the browser: names, phones, e-mails, talk numbers, and the two contacts at its head. The rows are compared with the speakers we have and marked _new_, _changed_ (with the value before), _back on the list_, or proposed for _retirement_ when absent from the new list; a name already known in another congregation asks whether it is the same brother, who then moves with his visits. The PDF stays open beside the rows for checking; a scanned PDF (an image) is filled in by hand. Nothing is saved before « Enregistrer », which applies everything at once and keeps the PDF on the congregation, replacing the previous one.

**Retiring and deleting.** A speaker no longer on his congregation's list is _retired_ (« Retirer de la liste »): no longer offered when assigning a part, but his history stays and a talk already planned stays on its programme, flagged « n'est plus sur la liste ». A retired speaker can be put back, or _deleted for good_: his planned talks are freed (the part goes back to « à pourvoir »), his name and contact details are erased, and past programmes then read « Orateur extérieur · _congregation_ ». A congregation can be deleted once no speaker is left in it.

**Our list.** The other tab, « Notre liste », is the list we send. Its candidates are the members of an organigram role an administrator picks in **Réglages → Orateurs extérieurs** (a team such as « Orateurs publics »); each candidate is ticked « Sur notre liste » or not, so the role is managed in the organigram and the list here. For each brother on it: the talk outline numbers he prepares, a note for the other congregations, and his shared contact — up to two phones and two e-mails, the first of each following his record by default (« De sa fiche »), replaced by another one, or not shared. The list is headed by the coordinator (from the service committee) and the public talk coordinator, the holder of the role the congregation created for that task and linked in Réglages.

The list prints as a PDF in the congregation's language. « Envoyer notre liste » sends it by e-mail, one message per congregation to its public talk coordinator so none sees the others' addresses; the dialog shows exactly what goes out — the sender (the app's address), the reply-to (our public talk coordinator), the recipients, the coordinators in copy if asked, the subject, the message and the PDF. It can also be downloaded and sent from one's own mailbox, then « marquée envoyée ». « Envois » shows when the list last went to each congregation, and which are no longer up to date because the list (or a brother's record it follows) changed since. An installation without e-mail sending offers the download and « marquer envoyée » only.

When assigning a programme part — typically the public talk — managers pick a speaker from this list, least recently here first, with his congregation and talk numbers under his name. External speakers don't show up in publisher screens, statistics, or activity reports.

**Permissions**

- _External Speaker Viewer_ — open the list, the speakers and congregations, the kept PDFs, our list and its PDF (with the brothers' shared contacts), and pick speakers when assigning a part
- _External Speaker Manager_ — also add and edit congregations and speakers, update a list, retire, put back and delete, edit our list, send it and mark it sent

## Schedule template responsibility

Each schedule template can name a **responsible role** (Settings › Schedule templates). Whoever holds it, its leader and deputies, fills and publishes the schedules made from that template, and changes their parts or duties (adding, editing, deleting and reordering them), on every meeting, without the full Program Manager permission. The meeting itself is its event type's.

Each event type can also name a **responsible role** (Settings › Event types). Whoever holds it creates the type's meetings, changes their date, hours and type, and deletes them, without any right over their schedules. Deleting the type itself is the types' managers': it takes its events, past ones included, with their schedules and its repetitions, after a dialog saying how many and who is told; an event with attendance recorded keeps it (D79).

This is useful for delegating: "this elder runs the midweek programme, that brother the services."

A schedule template with no responsible is left to those with the Program Manager permission. Changing the templates themselves needs _Can create and configure meeting templates_.

## Permissions

| Permission               | Can do                                                                                                           |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Any authenticated user   | View and manage their own days off; generate, copy, regenerate, and revoke their personal calendar feed          |
| Program Viewer           | View events, programmes, and template list                                                                       |
| Program Manager          | Create, edit, release, un-release, and delete events. Assign publishers. Manage templates                        |
| External Speaker Viewer  | Open the external speaker registry and pick from it                                                              |
| External Speaker Manager | Add and edit external speakers and their congregations, update a list, retire and delete, edit and send our list |
| Schedule responsible     | Fill, publish and change the schedules of their schedule template                                                |
| Event type responsible   | Create, change, change the type of, and delete the meetings of their event type; see their kinds' repetitions    |
| Admin                    | Everything, including creating new templates                                                                     |

See [Roles and Permissions](roles-and-permissions.md) for the full list of permissions across all features.

## Related

- [Publishers](publishers.md) — Days off help program organizers avoid scheduling absent publishers
- [Feature Overview](feature-overview.md) — See all features at a glance
