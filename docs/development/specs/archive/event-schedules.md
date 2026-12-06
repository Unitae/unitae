> **Historical record, archived 2026-12.** The steady state is in [events.md](../../events.md); this file keeps the decisions and the plan as they were built.

# Spec: Event schedules — programmes and duty schedules, each published on its own

**Status:** Being built (2026-11-30) — direction agreed with the author; the plan's §3 says which
steps have shipped. Meeting attendance has shipped
([Meeting Attendance](../../meeting-attendance.md)); the implementation plan is
[event-schedules-plan.md](./event-schedules-plan.md).
**Author:** Nathanaël Cherrier
**Feature area:** `features/events` (events, templates, programmes, absences) + `features/dashboard` +
`features/display-board` + `features/settings` (templates, data transfer)
**Related:** [Meeting Attendance](../../meeting-attendance.md), [Permissions & Roles](../../permissions-and-roles.md),
[Architecture Conventions](../../architecture-conventions.md), [Data Transfer](../../data-transfer.md)

> This is a proposal, not documentation of current behavior. Once built, the steady-state behavior
> should be folded into the relevant `docs/` pages and this file archived.

## 1. Problem

An `Event` today is three things at once:

- **the meeting** — a template, a date, start and end times;
- **its content** — the spiritual programme (`EventPart`) and one fixed list of service duties
  (`EventServicePart`: sono, estrade, accueil, nettoyage);
- **its publication** — one `status` (`draft` | `released`) for all of it.

So the brother who prepares the duties waits for the programme to be ready (or the reverse) before
anything can be published. A congregation cannot add a rota of its own (a separate « Accueil » team, a
« Visioconférence » rota) without it landing in the one services list. And personal absences
(« Mes absences ») are stored as events with the `day-off` template, which every query on meetings has
to filter out.

## 2. Goals / Non-goals

**Goals**

- `Event` = **anything on the congregation's calendar** (meetings, Mémorial, other events) — nothing
  else.
- An event holds **any number of schedules**, each with its **own draft/published status**: the
  spiritual programme and as many duty schedules as the congregation wants, named freely.
- Templates describe **schedules** (one template per schedule, one responsible each); what an event
  is (weekday, times, attendance) moves to an **event kind**.
- Personal absences get **their own table**.
- Cover the other schedules a congregation produces — cleaning by group, public witnessing points,
  field service meetings, theocratic and shared-building events — **with events alone**: multi-day
  events, duties assigned to groups, custom fields on event kinds, weekly repetition rules. What each
  printed sheet looks like is a matter of board documents ([event documents](../event-documents.md)).
- A **weekly calendar view** of events beside a redesigned list (§6.1).
- No behaviour regression: the board, dashboard, notifications, conflicts, calendar feed and archive
  keep working throughout, with the old image running on the new schema during each rollout.

**Non-goals**

- **Rotation** (filling a duty across a series of events by cycling through groups or places) — a
  later feature on top of this model.
- Events organised by other congregations sharing the building, visible cancellations, room booking —
  later.
- New permissions — the existing programme permissions cover every schedule (§3).
- Attendance — it stays on `Event` and is unaffected ([Meeting Attendance](../../meeting-attendance.md)).

## 3. Decisions already taken

| # | Decision |
|---|---|
| D1 | Personal absences move out of `Event` into their own table. |
| D2 | An event can have as many schedules as wanted; congregations create custom ones. |
| D3 | The congregation-wide programme permissions (« Gérer », « Attribuer », « Publier les programmes ») keep covering **every** schedule. Rights specific to one kind of schedule go through the schedule's template (its responsible role), as today. |
| D4 | The board's programme document keeps showing the duties under the meeting, as it already shows the service parts — now schedule by schedule, published ones only. |
| D5 | ~~Weekly schedules stay out of scope.~~ Superseded by D14: a week is a multi-day event. |
| D6 | Deleting a programme never deletes the event or its attendance. Shipped with attendance: today an event with counts loses its parts and services and goes back to draft; with schedules, deleting a schedule simply never touches the event. |
| D7 | Revised by D54 (an event kind has a responsible of its own). **Templates describe schedules, not events.** One template per schedule (« Programme de la réunion de semaine », « Services », « Nettoyage »…), each with **one responsible role**. There is no whole-event responsible any more. |
| D8 | Publishing respects the template's rights: a responsible may publish the schedules of their template only; bulk publish acts only on the selected schedules the person may publish and says how many it skipped. |
| D9 | **At most one programme schedule per event**; duty schedules are unlimited. |
| D10 | ~~Absences stay owned by a user account.~~ Superseded by D27. |
| D11 | Event kinds and shared schedule templates (§5): confirmed. |
| D12 | Creating events by hand (one at a time since D74): every event created arrives with **all** the schedules its kind suggests (revised 2026-11-24: no checkbox per schedule, no responsible shown in the form). A schedule an event does not need is deleted from that event; templates no kind suggests are added from the event. Only new events take the kind's current schedules: events already prepared are updated by hand. ~~Recurring events stay empty meetings (§5.1a).~~ Revised by D65: the job's events get their kind's schedules too. |
| D13 | A duty is assigned to a **person, a publisher group or free text** (another congregation, an outside body). |
| D14 | **Multi-day events**: an event kind can last several days (« Semaine de nettoyage », Monday to Sunday). Weekly schedules are duty schedules on such events. |
| D15 | **Custom fields** defined on the event kind (« Lieu », « Salle », « Format »…), values on each event; no dedicated place model. A field decides once whether it shows on documents — **including on print**: people without an account rely on the printed sheet (e.g. the videoconference access details). |
| D16 | ~~Repetition lives on rules created from an event.~~ Revised by D55–D57. **Several events of the same kind every week** (eight field service meetings): repetition lives in **rules**, not on the kind. « Répéter chaque semaine » on an event creates one. |
| D17 | Printed layouts (events list by kind, tables, weekly timetable) are **board documents** built on events, specified separately. |
| D18 | A **weekly calendar view** of events joins the list, which is redesigned. |
| D19 | Word: « planning » (FR) / « schedule » (EN) for a schedule; « Programme » / « Program » for the spiritual one. |
| D20 | Revised by D57 (no question on the event; the repetition's own form, « À partir du »). **Rules have validity dates.** « Modifier à partir du … » ends the current rule the day before and starts a new one; the « Agenda hebdomadaire » sheet shows changes to come (« à partir du 1er déc. »). |
| D21 | **One-time change**: an event created by a rule can be changed on its own (time, place, any field) or deleted, without touching the rule; a later rule change never overwrites it. |
| D22 | Revised by D57: the « Déplacer aussi les N … préparés » box stays, on the repetition's form. **« Cette réunion et les suivantes » keeps the rule shipped with attendance**: empty meetings move by themselves; prepared ones are offered (« Déplacer aussi les N réunions préparées »), and their assignees are told; a meeting with attendance counts never moves. |
| D23 | **Attendance only on one-day kinds**: a kind lasting several days is always « Non comptée » (`attendanceKind = 'none'`). |
| D24 | **A duty assigned to a group** notifies the group's overseer and assistant (e-mail; push later); every member of the group sees it on the dashboard (« Mes prochaines affectations ») and in their calendar feed. No absence conflict and no cadence for a group or text assignee. |
| D25 | New congregations get the **same three seeded kinds** as today (midweek meeting, weekend meeting, Mémorial); congregations add the others. |
| D26 | The **demo seed** shows the new kinds (cleaning weeks by group, field service meetings, public witnessing) from the PR that ships rules, fields and group assignees. |
| D27 | **An absence belongs to the person**: the publisher record when the account has one, the account otherwise. It follows the record when an account is unlinked or linked; deleting an account deletes only its absences without a record. Events an account prepared keep their schedules and lose only their author. |
| D28 | ~~Superseded by D54.~~ **Event-level rights** (no whole-event responsible, D7): « Gérer les programmes » everywhere; a responsible of a schedule template the kind suggests may create events of that kind (its suggested schedules created as drafts), change their date, hours, fields and kind, and delete one that has no schedule but theirs. |
| D29 | **The board's programme document** is configured per event kind with the schedule templates it shows, the suggested ones ticked by default. |
| D30 | **No « Fusionner »** for schedule templates: a congregation points its kinds at one template and deletes the other. |
| D31 | **Strict D7 in the backfill**: a template that had both a programme and a service responsible gives its « Services » schedule template to the service responsible alone; the programme responsible no longer fills or publishes those duties. Said in the release notes. |
| D32 | **« Arrêter la répétition »** (from its panel, D78): the rule ends the day before; the events after it are deleted with their schedules after a warning dialog (D67); events changed on their own and ones with counts stay. |
| D33 | Generalised by D59. **Conductors are duties**, shown inline: a field service meeting's duty schedule « Conducteurs » holds one or two duties, and the event form shows it as « Conducteur(s) », so conductors keep notices, absence checks and their feed. |
| D34 | **A rule can carry its own name**: a rule named « Prédication par groupe », with no place and no conductor, creates events of that name, and « Agenda hebdomadaire » prints the name in its cell. No separate note. |
| D35 | Refined by D62 (roles, a default on the kind). **An event can have an audience**: everyone (default), or one or more publisher groups and/or chosen people. It is a **restriction**: only the audience, the event's assignees and the people who prepare it ever see it: whoever manages, assigns or publishes programmes, the kind's person in charge and its schedules' (as #761 reads it; « ceux qui le préparent » on screen and in the help). Per-group meetings are one rule per group in the same slot (a rule's audience is copied onto its events). On the board a signed-in reader sees their own group's event; paper and other readers see nothing of it (D80), the collapsed cell « Par groupe » coming with « Agenda hebdomadaire » (§5.3a). |
| D36 | **Parts and duties are one kind of item** (decided 2026-11-21): one item table for templates, one for events, each with its allowed roles per slot. Duties get a type (preset) like parts, so a share message, slot labels and allowed-role defaults reach them too. The schedule's kind decides which fields an item shows: sections, tracks and durations in a programme; group and text assignees (D13) in a duty schedule. |
| D37 | **A schedule's responsible** shows as the role, then its titulaire, then its adjoints (design round A). |
| D38 | **Two forms stay**: a schedule's structure (rare, many options) on its own « Modifier le planning » page; the day-to-day assigning in the event view. Merging them would need another design. |
| D39 | **A template's responsible may add** a schedule of their template to an event, besides filling and publishing it. |
| D40 | **« Changer le type » warns and asks**: every schedule of the old kind is kept by default; unticking one removes it with its assignments. The new kind's suggestions are offered, a second programme only once the old one is unticked. |
| D41 | **Deleting a published schedule** tells its assignees: « Attribution annulée ». |
| D42 | **Bulk publish confirms first**, saying what will be published and what stays a draft, and why (not yours, someone absent). |
| D43 | **« Tout publier »** on the event publishes every schedule the person may publish, beside each schedule's own button. |
| D44 | **A schedule can be renamed on one event only**; its template keeps its name. |
| D45 | **A reader sees only published schedules**, with no mention of the others. |
| D46 | **Members see events only through surfaces** (decided 2026-11-22; made precise by the user, 2026-12-06): a board document, a dashboard widget or a list, each taking the kinds it shows, filtered by audience (D35). « Events have no status and appear on documents that show events; schedules have a status and are created as draft. Once ready they are published and appear on documents that show schedules. » So a surface that shows events (the « Liste d’évènements » document, the events list and calendar, the calendar feed, an event’s page, the dashboard’s « Prochaine réunion ») shows every event the reader may see, whatever its schedules’ state; a surface that shows schedules (the programme and duty documents, a person’s assignments) shows an event only through a published schedule, and nothing of an event that holds none. |
| D47 | **A schedule without a template has no responsible** (decided 2026-11-22): only « Gérer », « Attribuer » and « Publier les programmes » reach it, and nothing records who created it. Only a manager can create one. |
| D48 | Revised by D54: the kind's responsible creates its events; « Autre évènement » has none, so only « Gérer les programmes » creates such events. **One-time events need no right of their own** (decided 2026-11-22): D28 covers an event of a kind; an occasional event (« Grand nettoyage ») gets its kind in Réglages, suggesting the schedule template whose responsible then creates them. No « Autre » exception, no « Créer des évènements » permission. |
| D49 | **Until per-schedule publishing (5b)** (decided 2026-11-22): publishing or unpublishing a whole event needs « Publier les programmes » or being responsible for every one of its schedules; a responsible moves an event only to kinds that suggest a schedule template they are responsible for; an event with no kind (old imports) is the managers' alone. With D31, a programme responsible of a template that also names a service responsible publishes again only once 5b publishes schedule by schedule. |
| D50 | ~~Superseded by D54.~~ **Deleting needs a schedule** (decided 2026-11-22, refining D28): a responsible of a schedule template the kind suggests deletes an event only when it holds schedules and every one is theirs. An event holding none (an empty meeting the job made) is the managers' alone. D28's other rights reach the responsible of any suggested template, services included: a services responsible creates, changes and moves events of the kind. |
| D51 | **A half-published event reads « Publié »** (decided 2026-11-23) until the event view and the list draw each schedule (5c, 8a): the label follows « has a published schedule », as members see it. The event-level « Publier » and « Retirer » act on every schedule the person may (D43), and the bulk routes do the same per selected event until the list selects schedules. |
| D52 | Event status gone (D64). **A schedule added to an event starts as a draft** (decided 2026-11-23), to be published on its own, beside any schedule the event holds, an emptied one included (user, 2026-11-23). The exception for an event that held no schedule and was published as it is is gone (user, 2026-12-06): an event never hides (D46), so its first schedule starts as a draft like any other; only a schedule the system fills starts published (D68). |

### 3a. Decided in design round B (2026-11-29)

Canvas page « plannings », Tour B rows; the user's answers are on its notes `tbQuestions` to `tb5Questions`.

| # | Decision |
|---|---|
| D53 | **Types are live identities; templates give defaults copied once.** An event kind's name, colour and responsible, and a schedule template's sort and responsible, are read live (a schedule keeps the name it was given, D44). Everything else (an event's name, hours and field values, the schedules it starts with, a schedule's items and allowed roles) is copied at creation; the event and its schedules then live on their own, and editing a kind or a template never touches existing events. The UI keeps « Modèle de planning ». |
| D54 | **An event kind has its own responsible** (a role, nullable). It decides the kind — its fields, its duration, the schedule templates its events start with, its default audience — creates events of the kind, changes their date, hours, field values and audience, deletes them, and manages the kind's repetitions. It gives no right over the schedules themselves: those stay with each schedule template's responsible (fill, publish, add their schedule to an event, D39). Replaces D28 and D50. After the update existing kinds have **no** responsible (only « Gérer les programmes » acts on them until one is set); « Autre évènement » has none. |
| D55 | **The repetition holds the values.** A repetition (rule) carries its weekday, hours, validity, name, field values, audience and the assignees of its kind's in-form schedules (D59). Each event it creates copies them; what one event changes is marked « Propre à cet évènement » with « revenir à … », and a later change to the repetition leaves it alone (D21). |
| D56 | **Repetitions have their own page**, « Répétitions », under Réunions beside Programmes, grouped by kind. The kind's responsible sees and edits the repetitions of their kinds, programme managers all of them; a schedule's responsible has no access. An upcoming change shows on the current repetition's row (« 10:00 à partir du 2 déc. »). |
| D57 | **Changing a repetition happens on its form**, never through a question on an event: « À partir du » in the save bar, the coming events listed with what each will do. Untouched events (§5.1a) follow; prepared ones are offered through « Déplacer aussi les N évènements préparés » (kept to avoid mistakes); events changed on their own, and events with attendance counts, never move. |
| D58 | **Weekday and weekend meetings are repetitions of their kind** like everything else that recurs: the kind loses its weekday, which moves to its repetition with the hours; ~~it keeps default hours only to prefill new events and repetitions~~ (revised by D77). |
| D59 | **The kind shapes the event form.** Its duration (a moment in the day, or whole days with a default number a single event may extend), its fields, and its schedule templates, each flagged « Dans le formulaire » or not. An in-form schedule's duties are filled in the event form like a field (conductors; the group of a cleaning week; the points of a witnessing weekend); the others open from the event page. |
| D60 | **Field types**: short text, long text, choice, link, date, person. A « person » field is a name, with no assignment and no notice; a task given to someone is a duty of an in-form schedule. |
| D61 | **Group and text assignees are allowed part by part**, like allowed roles today: the preset gives the default, the template item copies it, the event item too. A group assigned is told through its overseer and assistant (e-mail); its members see it on the dashboard and in their feed. Free text prints as written, unmarked. The picker lists groups before people. |
| D62 | **Audience** (refines D35): publisher groups, roles (« Pionniers permanents », read at the time of reading) and chosen people, combined. The kind gives a default, the repetition carries it, an event may change it for itself. Refined by D80. |
| D63 | **« Évènement » in generic UI**, never « réunion »: Unitae stores any time-based data, and some events are not meetings. |
| D64 | **An event has no status**; only schedules do. Quick views read schedules (« À préparer »: a schedule in draft or with an open slot). |
| D65 | **Every event created gets its kind's schedules**, the repetition job included (revises §5.1a, where recurring events stayed empty). An event without schedules exists only when they were removed on purpose, or for a kind that starts with none; only there does the list offer « Ajouter un planning ». |
| D66 | **List and calendar** (§6.1): every kind shown by default, each person's « Types » filter remembered; multi-day events at the top of their week; in the calendar, per-group events in the same slot merge into one block. |
| D67 | **A repetition may move and delete events that hold schedules** (decided 2026-11-29). Changing a repetition moves its later events with their schedules (the assignees of a published schedule are told); « Déplacer aussi les N évènements préparés » still asks before moving prepared ones (D57). Stopping a repetition, deleting a kind or a series passing the day deletes events with their schedules **after a warning dialog** saying what goes and who is told. Events changed on their own and events with attendance counts never move or go. A series no longer passes a day by deleting (D73). |
| D68 | **A schedule filled by the system starts published** (decided 2026-11-29): a schedule the repetition job creates whose values all come from the repetition (its in-form assignees, D55) is published at creation, so the event stays visible to members (D46). Any other schedule starts as a draft (D52). |
| D69 | **Changing an event's kind** (D40): the responsible of the event's kind, or « Gérer les programmes ». |
| D70 | **A kind's responsible edits their kind in Réglages** (Réglages › Types d’évènement), that kind only; « Gérer les modèles » keeps every kind. |
| D71 | **At the switch, existing job-made empty meetings receive their kind's schedules** (D65), as the job would make them (done by the new job itself, plan §13). |
| D72 | Its notice revised by D82. ~~**The job's publication sends no notice** (decided 2026-11-29): a person is told once, when the repetition names or changes them.~~ A schedule with a slot the repetition leaves open stays a draft: « filled entirely by the repetition » (D68) means every slot holds the repetition's assignee. |
| D73 | **An unticked date creates nothing, and removes nothing** (decided 2026-12-01): on « Créer des réunions », unticking a date means no event is created that day; an event already there stays, whoever made it (a person or the repetition job). Revises D67 for a series: a series passing a day deletes nothing. Deleting an event stays on its own page. |
| D74 | **No series: « Créer un nouvel évènement » creates one event** (decided 2026-12-01): « Créer des réunions » and its « Plusieurs semaines » go; the page becomes « Créer un nouvel évènement », one event of any kind at a time. Anything that recurs is a repetition (D56), whose job creates its events two months ahead; creating further ahead is the repetition's business, not a series'. On a day where a repetition already made that kind's event, it points to it (« Voir cet évènement », §5.1a). Revises D12; leaves D73 nothing to apply to. |
| D75 | **An event belongs to a repetition only at its exact hours** (decided 2026-12-02): « Créer un nouvel évènement » (D74) gives any kind's event its own hours, prefilled from the kind (first and last day for a whole-days kind, up to 31 days, one day only for a counted kind, D23), and never ties it to a repetition. When the job reaches the day, an existing event at a repetition's exact hours (or its kind's exact days) is that repetition's occurrence, and it makes no second one; at other hours it is an event of its own and the repetition makes its own. A day the kind already has an event on is refused on the form, pointing to it (« Voir cet évènement »); a second one-off goes through « Autre évènement ». Linking never sets `changedOnce`; a person changing an event does, from 7d-2d (D21). |
| D76 | **How a repetition changes from a date** (refining D57, D67, D72): a save of its form from « À partir du » on. **Decided 2026-12-02:** (1) in a week where the old weekday is past on the date and not the new one, or the other way round, the old one keeps its event: changing Wednesday to Monday from a Tuesday leaves that week's Wednesday; nothing moves before the date. (2) People of a published schedule it moves get **one e-mail each**, listing their moved assignments from the old date to the new; a person the repetition itself names is told as anybody else (D82). (3) ~~A person replaced on a repetition is not told~~ (D82). **Defaults taken while building, kept 2026-12-03:** (4) that rule holds both ways, as one event a week: changing Tuesday to Saturday from a Friday gives no Saturday that week either, and the change starts the Monday after. (5) « Déplacer aussi les N évènements préparés » is about moving, unticked at first, above the list: a prepared event that does not move takes the new values without asking, keeping what it holds of its own. (6) An event that stays (prepared and not moved, or changed on its own) is an **exception of the repetition that takes over**, standing for its week's day there: the job makes no second one that week and « revenir à … » leads to its day. One with counts keeps standing for its own day, so nothing offers to move it. None moves past the repetition's end. (7) An untouched event's duties schedule is published or a draft as the job would make it (D68, D72): a duty left open makes a published one a draft again. (8) A save that only touches values or the name starts a new repetition from the date too. (9) A duty the form no longer shows keeps its person; a person named by mistake and replaced before the notice left is not told. |
| D77 | **A kind has no day and no hours** (decided 2026-12-02, revising D58): Réglages shows neither, only which repetitions the kind has (« jeudi · 19:00 – 20:45 », « 8 récurrences », « Ponctuel ») and the way to them. A new event or repetition of a kind starts from its **latest repetition's** hours: the one in force that started last, else one to come, else the last that ended; **19:00 – 21:00** for a kind that never came back, the Memorial included. « Habituellement le … » shows when all its repetitions in force share a weekday. « Déplacer les N évènements à venir » goes: a repetition moves its own events (D57). **Reviewed 2026-12-03:** a copy of a kind takes its repetitions in force or to come, made by a programme manager (it has no responsible: nobody else could see or stop them), from that day on, with their rhythm, name, end and answers but not their people, whom naming would publish and tell at once; a kind of more than 7 days may have repetitions, its events then overlapping (revising 2026-11-30). The kind's stored weekday and hours stay until the contract step, read only to give a kind that never had a repetition its first. |
| D78 | **How a repetition stops** (decided 2026-12-03, refining D32, D67): « Arrêter… » in its panel, « Changer la fin… » once it has an end, and nowhere else (its form has no « Jusqu'au » once it exists). One dialog: « Dernier jour », what goes, what stays, how many people are told. (1) After the last day its events go with their schedules, prepared ones too; those changed on their own, with counts or already begun stay. (2) The change to come its row shows ends with it, or never takes place; one none of whose days comes is deleted, announced no more, and the job never gives its kind another. Another that takes over on a row of its own stays, and the dialog says so. (3) A later day, or « Sans fin », brings the weeks after its former end back, made by the next night's run; a week deleted by hand before the stop comes back too, since nothing records it any more. (4) **One « Attributions annulées » e-mail per person**, listing the dates of their published assignments that go, whom the repetition names among them; nothing is said of the repetition itself, and nobody is told when its end is moved or removed (revised 2026-12-03). Someone not told of an assignment yet is not told it is cancelled. (5) « Arrêter… » opens with no day chosen. |
| D79 | **Deleting a kind deletes everything of it** (decided 2026-12-03, refining D67): its events, past ones and those changed on their own included, with their schedules, its repetitions, and the schedule templates only it uses. Only attendance counts keep it (a count emptied again does not). The dialog says how many events to come and past, that who did what on past days is lost, how many repetitions stop and how many people are told: one « Attributions annulées » e-mail each, as when a repetition stops (D78). |
| D80 | **An audience never opens by itself** (decided 2026-12-03, refining D35, D62): (1) one whose groups, roles and people are all gone **stays private**: only who prepares the event and its assignees see it, and « Pour qui » shows nobody is left; « restricted » is therefore stored apart from the rows. (2) On the programme document and « Liste d'évènements », on screen and on paper, someone outside sees **nothing** of it; « Par groupe » comes with « Agenda hebdomadaire ». (3) A kind counted « Semaine » or « Week-end » is for the whole congregation (its counts feed the averages and the S-88); one « Comptée à part » may have an audience. Moving a private event to a kind counted « Semaine » or « Week-end », or counting so a kind that has an audience, is refused with the reason. (4) The attendance page hides nothing: an audience is not applied there, nor in its exports and the dashboard's entry card; « Prochaine réunion » and « Assistance la semaine passée » apply it. |
| D81 | **« Pour qui » has two choices** (decided 2026-12-03, refining D62): « Toute l'assemblée » and « Certains seulement », the second with three lists that add up, at least one of them chosen: publisher groups, roles, people. **Nothing marks an event that is not for everyone**, in the list or on its page. The calendar feed holds the events one is in the audience of, beside one's assignments; the home page gets no block for them, and « Mes prochaines attributions » shows assignments on private events as on any other. |
| D82 | **What a repetition publishes is told as any publication** (decided 2026-12-04, revising D72 and D76 (3)): being named on a repetition tells nobody; when the job publishes a schedule (D68), its people are told by the notice of a publication by hand, those of one night in **one e-mail per person** with their dates. A change of the repetition tells, by a single event's rule, who it gives a published assignment and who it takes one from, each in one e-mail; a schedule that goes back to a draft tells its people nothing more (what waits for them goes, but someone already told they no longer have an assignment still is). An assignment moved before its first notice left is told at its new date, once. One notice still waits per assignment, so a mistake put right within the half hour is told nobody: only the sending groups them. |

## 4. Current implementation (verified)

- `Event` has `status`, `eventParts`, `eventServiceParts`, `templateId`, `createdById` (null = created
  by the recurring-events job) and `attendance`. Both item tables hang off `eventId` with
  `onDelete: Cascade`.
- `EventTemplate` has `parts` (`TemplatePart`), `serviceParts` (`TemplateServicePart`) and
  `responsibles` (`TemplateResponsible`, one row per `scope`: `programme` | `service`). The scopes are
  not peers: `programme` covers the whole event including service parts, `service` covers only the
  service parts (`events/model/responsibility-scope.type.ts`, `scopesCovering`). It also carries
  what attendance added: `attendanceKind` (`none` | `midweek` | `weekend` | `separate`) and
  `generatedUntil`, the high-water mark of its recurring events. `isRecurring` is kept equal to
  `weekDay != null`.
- **Publication** is `releaseEvent` / `unreleaseEvent` (`events/server/event-status.server.ts`), which
  compute notification targets from both part lists at once. About 40 files read `Event.status`
  (dashboard queries, board documents and links, programme list, conflicts, share messages, cadence).
  Attendance deliberately ignores it: the dashboard card, the attendance page, its exports and the
  programme's « last week » line read every event of a counted template, draft or not.
- **Items:** `eventParts` / `eventPart.*` appear in ~60 files, `eventServiceParts` /
  `eventServicePart.*` in ~50.
- **Meetings created ahead** ([Meeting Attendance](../../meeting-attendance.md)): a daily job
  (`extendRecurringEvents`) keeps every recurring template's events created two months ahead as
  **empty meetings** — no author, no part, no service, no attendance (`EMPTY_MEETING`,
  `events/server/untouched-event-filter.ts`). It only creates after the template's `generatedUntil`,
  which every creation path raises, so a deleted or passed week never comes back. Nothing keys an event
  on (template, day): the job, series creation and moving empty meetings all lock the template row
  first (`lockTemplates`), and `recurring-events-race.integration.test.ts` proves the job and a series
  together never create a day twice.
- **Only empty meetings are touched automatically.** They move with their template's weekday or hours
  through the explicit « Déplacer les N réunions à venir » (`moveEmptyMeetings`, each to the new day of
  its own week), take the new zone's hours when the congregation's time zone changes
  (`reanchorEmptyMeetings`), are deleted with their template and on a day a series passes on purpose.
  Meetings with a programme, an author or counts are never moved or deleted that way.
- **Creation** (`programme-creation.server.ts`): `createProgrammeSeries` and `createProgrammeOnDay`
  give an existing event without a programme the template's parts and services (`fillMeeting`)
  instead of creating a second one; an empty meeting takes the person as author. The programme list
  shows such events as « <template name> · Pas encore de programme ».
- **Deletion** (`delete-events.server.ts`): an event without counts is deleted; an event with counts
  only loses its parts and services and goes back to draft (D6), its attendance intact.
- **Absences:** day-off events, owned through `Event.createdBy` (an account, resolved to a member
  through `createdBy.memberId`); ~17 files reference the `day-off` template key, and ~14 routes reach it through
  `PROGRAMME_EVENT`. The `freeform` template backs « Autre évènement » and becomes a kind of that name,
  with no suggested schedules and no rules.
- **Board:** `ProgrammeView` renders an event's parts, then its services in two foldable columns, and
  the « Assistance la semaine passée » line when the congregation turned it on.
- **Archive:** version 2.15; events, templates, parts, service parts and attendance are separate
  files.

## 5. Target model

Today's `EventTemplate` mixes two things that D7 separates:

- **what an event is** — name, default start and end times, colour, attendance kind, its responsible
  (D54); its weekday and recurrence go to repetitions (D58):
  an **event kind** (the « event kind name » the programme list already shows on a meeting without
  a programme);
- **what a schedule contains** — parts or duties and who fills them: a **schedule template**.

```prisma
model EventKind {                   // today's EventTemplate, minus its content and its single weekday
  id, key, name, colour
  attendanceKind String @default("none") // as shipped; 'none' whenever durationDays > 1 (D23, CHECK)
  wholeDays    Boolean @default(false) // D59: whole days, no hours (as built, #728)
  durationDays Int @default(1)      // D14: 7 for « Semaine de nettoyage », Monday to Sunday; a single
                                    // event may run longer (D59)
  defaultStartTime, defaultEndTime  // prefilled on new events and rules
  responsibleRole Role?             // D54 — decides the kind and its events; null = managers only
  defaultAudience                   // D62 — copied onto new rules and events
  fields                    EventKindField[]               // D15
  rules                     RecurrenceRule[]               // D16
  defaultScheduleTemplates  EventKindScheduleTemplate[]    // suggested when adding schedules (§5.1)
  events                    Event[]
}

// Every table below carries `congregationId` and the standard RLS policy, like every tenant table.

model EventKindField {              // D15 — a custom field of a kind (removed → its values go, Cascade)
  id, eventKindId, name, type ('text' | 'longText' | 'choice' | 'link' | 'date' | 'person'), options String[], order
  showOnDocuments Boolean @default(true)   // board documents, screen and print alike
}

model RecurrenceRule {              // D16 — « Répéter chaque semaine »; Cascade from its kind
  id, eventKindId, weekDay, startTime, endTime
  name           String?            // D34 — the events' name when set, else the kind's
  fieldValues    Json               // copied onto each event it creates (place, format…)
  assignees      Json               // D55 — the in-form schedules' assignees, copied onto each event
  audience       EventAudience[]    // D62 — copied onto each event
  validFrom      String             // D20 — local day `YYYY-MM-DD`, inclusive
  validUntil     String?            // D20 — null = open-ended
  generatedUntil String?            // today's template high-water mark, now per rule; a split's new
                                    // rule inherits the old one's
}

model ScheduleTemplate {            // one per schedule, shared by any event kind
  id, name, kind ('programme' | 'duty')
  responsibleRole Role?             // ONE responsible (D7): may fill and publish schedules made from it
  items  TemplateItem[]             // parts in a programme, duties in a duty template (D36)
}

model TemplateItem {                // D36 — a part or a duty of a schedule template
  id, scheduleTemplateId, name, order, presetId?
  section?, track?, trackOrder?, durationMin?, speakerLabel?, readerLabel?, allowExternalSpeaker
  allowedRoles TemplateItemAllowedRole[]   // per slot: main, second
  allowsGroup, allowsText Boolean   // D61 — from the preset by default, like allowed roles
}

model EventKindScheduleTemplate {   // which schedule templates an event kind starts with, in order
  eventKindId, scheduleTemplateId, order
  inForm Boolean @default(false)    // D59 — its duties are filled in the event form
}

model EventAudience {               // D35 — none for an event for everyone
  eventId? | recurrenceRuleId? | eventKindId?
                                    // exactly one: the event's audience, the rule's (copied on create), or the
                                    // kind's default
  groupId? | roleId? | memberId?    // exactly one: a publisher group, a role (D62), or a person
  congregationId                    // + RLS, like every tenant table
}

model Event {                       // anything on the calendar, one day or several (D14)
  id, name, description, startDate, endDate, eventKindId?, createdById?, congregationId
  restricted   Boolean              // D80 — false = everyone; true = its audience only, even when all gone
  audience     EventAudience[]      // D35
  origin       String               // 'job' | 'manual' | 'import' — who created it; the untouched-event
                                    // test (§5.1a) reads this, never a null author
  recurrenceRuleId Int?             // SetNull: a deleted rule leaves its events
  occurrenceDay    String?          // the rule's day this event stands for, kept when it is moved once;
                                    // unique (recurrenceRuleId, occurrenceDay) — one event per occurrence
  allDay      Boolean @default(false) // a whole-days event: first day 00:00 to last day 23:59 (#728)
  changedOnce Boolean @default(false) // D21 — edited on its own; later rule changes leave it alone
  fieldValues EventFieldValue[]     // D15
  schedules   Schedule[]
  attendance  Attendance?           // as shipped, unchanged
  // no status (D64): an event shows on every surface that shows events; its schedules, once published, on those that show schedules (D46, §5.3)
}

model EventFieldValue { eventId, fieldId, value }

model Schedule {                    // one schedule of one event
  id, eventId (onDelete: Cascade), scheduleTemplateId? (onDelete: SetNull), name, kind, order
  status  String @default("draft")  // 'draft' | 'published' — per schedule
  items   Item[]                    // parts in a programme, duties in a duty schedule (D36)
  // at most one programme schedule per event (D9): partial unique index on (eventId) where kind = 'programme'
}

model Item {                        // D36 — a part or a duty of one schedule; (scheduleId, eventId) → Schedule
  id, scheduleId, eventId, templateItemId?, name, order, presetId?, note, hasConflict
  topic?, section?, track?, trackOrder?, durationMin?, speakerLabel?, readerLabel?   // programme items
  allowExternalSpeaker, externalSpeakerId?
  // the main slot: exactly one of these, or none (open); a CHECK keeps them exclusive. Group and text
  // (D13) only in a duty schedule; group deleted → open
  assigneeId      Int?              // Member
  assigneeGroupId Int?              // PublisherGroup
  assigneeText    String?           // another congregation, an outside body
  assistantId     Int?              // the second slot (reader, assistant), when the preset has one
  allowedRoles ItemAllowedRole[]    // per slot: main, second
}

model Absence {                     // « Mes absences »
  id, startDate, endDate, note, congregationId
  memberId?                         // D27 — the person, when the account has a record
  accountId?                        // who entered it; the owner when there is no record
}
```

### 5.0 What the other schedules become

| Printed sheet | Events | Schedules / fields |
|---|---|---|
| Cleaning by group | « Semaine de nettoyage », 7 days, one weekly rule | duty schedule « Nettoyage », duty assigned to a **group** |
| Public witnessing points | « Témoignage public », weekend, one weekly rule | duty schedule whose duties are the points, each assigned to a **group** |
| Field service meetings | « Réunion pour la prédication », **eight weekly rules** (and named rules such as « Prédication par groupe », D34) | fields « Lieu », « Format »; duty schedule « Conducteurs », one or two duties shown inline (D33) |
| Theocratic events | circuit assembly, convention (multi-day), pioneer meeting, visit week, special talk, Mémorial | field « Lieu » |
| Shared-building events | one kind per kind of event | fields « Concerne », « Salle », « Modifications » (free text until G is designed) |

### 5.1 Event kinds and schedule templates

- A schedule template is **shared**: one « Services » template can serve both meeting kinds, with one
  responsible, instead of being copied into each.
- An event kind lists the schedule templates its events start with (e.g. « Réunion de week-end » →
  « Programme du week-end », « Services »). They are suggestions: « Ajouter un planning » on an event
  offers them first, then any other schedule template, then a blank one.
- Every event created, the repetition job's included, starts with the kind's schedules (D65).

### 5.1a Untouched events

Every event created gets its kind's schedules, the job included (D65), so « empty » can no longer mean
« no schedule ». An event is **untouched** when it was **created by the job (`origin = 'job'`), has no
attendance, is not `changedOnce`, has no field value and no assignee other than its rule's, and every
schedule is still as created** — no item added, removed or edited. Untouched events move with their
repetition by themselves; prepared ones only when « Déplacer aussi » is accepted (D57). Deleting never
needs this test: it always warns first, whatever the events hold (D67), and never takes an event
changed on its own or with counts. A change of the congregation's time zone re-anchors untouched
events only. Creating an event by hand (D74) on a day where the job already made that kind's event
leaves it and points to it (« Voir cet évènement »), never a duplicate.

### 5.2 Kinds of schedule

- **`kind` fixes the shape of the items**, not the name: items are one table (D36), and a `programme`
  schedule's items are parts (section, track, duration, reader slot, external speaker…) while a `duty`
  schedule's are duties (name, preset, assignee, allowed roles, a group or text assignee). Names, number
  and order of duty schedules are free.
- At most one programme schedule per event (D9), enforced in the database.
- An event with **no schedule** is valid: its schedules were removed on purpose, or its kind starts
  with none (D65). The list offers « Ajouter un planning » there.

### 5.3 Publication

- Each schedule is published or unpublished on its own. Publishing notifies **that schedule's
  assignees only**.
- An event appears, whatever its schedules' state, on every surface that shows **events** (the
  « Liste d’évènements » document, the events list and calendar, the calendar feed, an event's page, the
  dashboard's « Prochaine réunion »), filtered by audience. A surface that shows **schedules** (the programme
  and duty documents, a person's assignments, notifications) shows an event only through its **published**
  schedules; a draft schedule stays invisible there, and an event holding no schedule has nothing there (D46,
  user, 2026-12-06).
- **Exceptions, as today:** attendance reads every event of a counted kind whether or not it has a
  published schedule — the dashboard card, the attendance page and side panel, the S-88 and spreadsheet
  exports, and the programme's « Assistance la semaine passée » line. A meeting whose programme is a
  draft still takes place. The programme list and the calendar show events without a published
  schedule to the people who prepare them, the kind's responsible included (D54).
### 5.3a Audience

- An event with an audience (D35, D62) is visible only to: the members of its groups, the holders of
  its roles (read at the time of reading), its chosen people, its kind's responsible (D54),
  the assignees of its schedules (a conductor from another group sees the meeting they lead), and the
  people who prepare programmes (« Gérer », « Attribuer », « Publier les programmes », and the
  responsibles of its schedules). Everyone else never receives it: not in lists, the calendar, the
  dashboard, the feed, notifications, search, or by its address (the event page refuses it).
- One rule applies everywhere: a single `visibleTo(viewer)` condition on events, used by every reader,
  exactly like « has a published schedule ». A person's groups are read at the time of reading, so
  moving to another group moves the meetings they see.
- Board and printed sheets: a document shows a reader the events they may see, and nothing of the others (D80).
  Paper and readers without an account get the events for everyone only. « Agenda hebdomadaire » alone has a cell for
  them: where a slot holds only events the reader may not see, and at least one of them is for a group, it reads
  « Par groupe » — never a place, a name or a conductor.
- Attendance and the S-88 are unaffected (D80): the attendance page shows every counted event. « Semaine » and
  « Week-end » kinds are for everyone; an audience on one of them, or on an event of one, is refused. A « Comptée à
  part » one may have an audience.
- Private stays private (D80): nothing but « Pour qui » itself opens an event, not its group, role or last person
  going, not a restore, not a change of kind.

- Who may publish a schedule: holders of « Publier les programmes » (every schedule, D3), or holders of
  its template's responsible role (that template's schedules only, D8) — today's
  `filterToManageableEventIds` rule, applied per schedule.
- Bulk publish (programme list): acts on the selected schedules the person may publish, skips the rest
  and reports « 12 publiés, 4 ignorés (vous n’êtes pas responsable de ces plannings) ».
- The board's programme document shows, under each event, its published schedules in order: the
  programme's parts as today, each duty schedule as the services block is today (D4).

### 5.4 Responsibility

- Each schedule template has **one** responsible role (D7): holders may fill and publish the schedules
  made from it, on every event. Today's `programme`/`service` scopes and the « programme covers
  services » asymmetry (`scopesCovering`) disappear.
- A role's holders are **every seat** of it: its leader and its deputies (« adjoints »), whether the seat is
  on the account or on the publisher record — as for today's template responsibles, whose test pins it.
- Congregation-wide permissions cover every schedule (D3). No new permission key.
- Each event kind may have **one** responsible role (D54): holders decide the kind and its events and
  repetitions, never its schedules. A responsible of a schedule template the kind suggests gets no
  event-level right from that (D28 and D50 are gone): a services responsible no longer sees every draft
  programme of an event they could edit, which D45 wanted anyway.

### 5.5 Absences

- `Absence` belongs to the person (D27): the record when there is one, read directly for conflicts,
  the account otherwise. Conflict checks, candidate facts, engagement and personal assignments read `Absence`
  instead of filtering day-off events.
- The `day-off` system template disappears once nothing writes day-off events.

### 5.6 Changing a repetition

A repetition is changed on its own form (« Répétitions » › a repetition, D56–D57), never through a
question on one of its events:

- **An event on its own** (D21): its form shows the repetition's values; what it changes is marked
  « Propre à cet évènement » with « revenir à … » and the event is `changedOnce`. Deleting one
  occurrence is the same: it is gone and never recreated (high-water mark). A date beyond the 2-month
  horizon can be created early by hand to change it; the job sees an event of that occurrence
  (`occurrenceDay`) and leaves it.
- **The repetition from a date on** (D20, D57): its form takes « À partir du » in the save bar and lists
  the coming events with what each will do. The current rule gets `validUntil` = the day before, a new
  rule starts on that day with the new values. The future events of the old rule from that day on that
  were not `changedOnce` go to the new rule, each to the new weekday within its own week, with the new
  rule's times, field values, audience and in-form assignees — so a deleted week stays deleted. The new
  rule inherits the weeks the old one made (the Sunday of the last week it made an event of, from its
  `generatedUntil`), so no passed week comes back and none is left out. From its first day or before, the
  rule is changed in place.
  - **untouched events** (§5.1a) follow by themselves; one whose week already has its event on the new
    day is deleted;
  - **prepared events** are offered: « Déplacer aussi les N évènements préparés » (kept on purpose,
    D57). Moved, they keep their schedules, and the assignees of their published schedules are told.
    Left, they stay where they are, exceptions of the new rule (D76), marked `changedOnce`. One that does
    not move (only values change) takes the new values without asking, but what it holds of its own (D76);
  - **an event with attendance counts never moves**, even on the day the rule is split.
- **« Arrêter… »** (D32, D67, D78): the rule gets `validUntil` = its last day; after it, the events are deleted with
  their schedules after a dialog saying what goes and who is told; events changed on their own, with counts or begun
  stay, linked to it. A change to come starting after the last day is deleted with its events, those that stay becoming
  events of their own; a rule none of whose days comes by then is deleted whole; with one left or none, its kind's mark goes back to
  yesterday, and with none its stored weekday goes, so the backfill gives it none and the next one starts afresh. Lengthened, its mark (and its kind's, when it is the only one) goes back to its
  former end, so the job makes the weeks after it.
- The job creates events only inside each rule's validity, one per occurrence (the unique index), each
  with the kind's schedules (D65).
- A kind's duration or attendance cannot change into a combination D23 forbids: a counted kind is set
  to « Non comptée » before it lasts several days; its counts stay.

## 6. Behaviour by surface

| Surface | Change |
|---|---|
| Programme list | Redesigned (§6.1): one row per event, filtered by kind; each schedule shows as a chip with its status. Publish / unpublish act on schedules, within the person's rights (§5.3). An event without schedules (removed on purpose, or a kind that starts with none, D65) stays listed and offers « Ajouter un planning ». |
| Calendar (new) | Weekly view of every event (§6.1). |
| Event view | One section per schedule, each with its own « Publier » and its responsible. |
| Creation (by hand, recurring job) | By hand: one event at a time, « Créer un nouvel évènement » (D74), with all the kind's suggested schedules (D12). The recurring job extends **rules** (D16) — today's two-month horizon and high-water mark, per rule instead of per template — creating events with the rule's values and the kind's schedules (D65). An existing event of that occurrence is left, not duplicated; creating by hand on such a day points to it (« Voir cet évènement », §5.1a). |
| Deleting | Deleting a schedule never deletes the event (D6). Deleting the event deletes its schedules and its counts; bulk « delete the programmes » on events with counts removes their schedules only, as today. Deleting a kind deletes its events, past ones included, with their schedules and its repetitions after a warning (D67, D79); events with counts keep blocking it. |
| Settings (Réglages › Programmes) | Two lists: **event kinds** (name, colour, responsible role, duration, default times, attendance — offered on one-day kinds only, D23 —, default audience, custom fields of every type incl. date and person, the schedule templates its events start with, each « Dans le formulaire » or not; repetitions are on their own page, D56) and **schedule templates** (name, kind, responsible role, parts or duties). The « Afficher l’assistance sur le programme » switch stays. |
| Event form | Built from its kind (D59): name, date and hours (or first and last day), the kind's fields, its in-form schedules' duties, audience. On an event from a repetition, values come from it and what changes is « Propre à cet évènement »; no question on save (D57). |
| Repetitions (new) | « Répétitions » under Réunions (D56): every rule by kind, a side panel, its form (§5.6). |
| Dashboard | « Prochaine réunion », open parts, upcoming assignments and responsible conflicts read published schedules and schedule-template responsibles. « Prochaine réunion » shows events of counted kinds only (user, 2026-11-30); the « À traiter » reminders of the viewer's own part or service read every event within three days. The attendance card reads events of counted kinds under way, whatever their schedules (§5.3). |
| Attendance | Page, side panel, S-88 and spreadsheet exports read `attendanceKind` from the event kind instead of the template; nothing else changes. « Pas de réunion » weeks are computed from the events of a kind's rules, as from a template's run today. |
| Board | Programme document as §5.3; event links resolve through published schedules. The « Assistance la semaine passée » line reads last week's events of counted kinds, published or not. |
| Notifications | Assignment notices fire on publishing a schedule, for its assignees. |
| Calendar feed | Assignments from published schedules, and events of the person's audiences (D35). |
| Absences | « Mes absences », absence list, conflicts read `Absence`. |
| Data transfer | New files (`schedules`, `template-schedules`, `absences`); parts and duties reference a schedule; import of older archives maps one programme schedule + one « Services » duty schedule per event and template, and day-off events to absences. Archive version bump. |
| Demo seed | Generates schedules and absences in the new shape. |

### 6.1 Calendar and list

- **Calendar (new):** a week grid (Monday to Sunday, hours down the side), every event placed by its
  time and coloured by kind; multi-day events as a band across the top; filters by kind; a draft marker
  read from its schedules (D64); clicking opens the event. Shows the eight field service meetings, the
  cleaning week and the meetings together, which the list cannot.
- **List (redesigned, D66; boards `TourB-Liste`, `TourB-Calendrier`):** stays the place to prepare and
  publish. Every kind by default, each person's « Types » filter remembered; quick views « À venir ·
  À préparer · Passés » read schedules (D64); one chip per schedule with its status and fill; a repeat
  marker (no audience tag, D81); multi-day events at the top of their week on a light ground; « Ajouter un
  planning » only on events without schedules (D65); the bulk bar says how many drafts the person may
  publish.
- **Calendar:** per-group events in the same slot merge into one block (« 2 groupes : NORD, SUD »);
  an event without schedules on a grey ground.

## 7. Migration (expand / contract, several releases)

The migration is applied before the running image is replaced, so every step must leave the
previous image working on the new schema. A **contract** is therefore always two releases: one image
stops reading and writing the old shape, and only the next release's migration drops it. The last
release before a contract's drop is the rollback point; an archive export is taken before it.

1. **Absences.** Create `Absence`; backfill from day-off events; the new image writes both, reads
   `Absence`. Next release: stop writing day-off events, delete them and the `day-off` template.
2. **Schedules — expand.** Create `ScheduleTemplate`, `EventKindScheduleTemplate` and `Schedule`;
   `EventTemplate` becomes the event kind (the Prisma model is renamed with `@@map("EventTemplate")`;
   the table keeps its name); add a nullable `scheduleId`
   to parts and duties and a nullable `scheduleTemplateId` to their template counterparts. Backfill:
   - per existing template: a `programme` schedule template named with the template's own name holding its
     parts, responsible = the `programme` scope role; a `duty` schedule template with no name and the key
     `services` (the catalogue names it « Services »; no language is stored) holding its service parts, responsible = the `service` scope role (falling back to the `programme` role
     only when there is none — D31); both linked as the kind's suggestions. Identical « Services »
     templates are **not** merged (D30);
   - per event: a programme schedule if it has parts, a « Services » schedule if it has service parts,
     each with `status` copied from the event; a re-run attaches to the event's existing schedule of the
     same template instead of creating one, and the event's status wins where they disagree (it is
     the previous image's last word);
   - per recurring template (in its own expand step, plan PR 7): one repetition rule (its weekday and
     times, `validFrom` = its first event's day, or today without one; open-ended), carrying over its
     `generatedUntil`; its events on the template's weekday link to it with their `occurrenceDay`, the
     empty meetings included; those whose hours differ from the template's are marked `changedOnce`;
     events on another weekday stay unlinked;
   - `attendanceKind` stays where it is (the template becomes the kind); the D23 CHECK is added with
     the duration, which every existing kind starts at 1;
   - duties keep their person assignee (`assigneeId`); group and text assignees start empty.
   The new image writes both shapes (event status kept in sync: released when any schedule is
   published).

   **Recurring events during the rollout.** The previous image's job locks the template row and reads
   the template's `generatedUntil`; nothing in the database stops two writers from creating the same
   day. Until the contract step, the new image therefore keeps both: it locks the **kind's row** (today's
   template row, which covers all its rules) before creating any event of the kind — job, series or
   move — and raises the template's `generatedUntil` along with each rule's mark, so an old worker
   still running never refills a day the new one passed; it reads the greater of the two marks, so a
   day the old worker passed is never refilled either; and a split of a kind's only rule also writes
   the template's weekday and hours, so the old worker follows the current rule. `recurring-events-race.integration.test.ts`
   is extended to run the old and the new path together.
3. **Schedules — switch reads.** Every reader moves to schedules and per-schedule status; per-schedule
   publishing becomes available in the UI.
4. **Contract.** Each image stops using what the next drops (plan §2): `Event.status` stops being
   written in plan PR 5, `TemplateResponsible` and the template items' `templateId` in PR 6, the
   kind-level weekday, hours and `generatedUntil` in PR 8. Plan PR 9 drops the first three, PR 10 the
   last. The items keep their `eventId`, held equal to their schedule's by a composite foreign key
   (`scheduleId`, `eventId`) → `Schedule(id, eventId)`. The kind's row stays the lock for its rules.

Any other service that reads these tables through its own copy of the schema must have that copy
refreshed and deployed before each contract step — including readers that take a null
`Event.createdById` to mean « created by the job » (`origin` says it from plan PR 0 on), and readers of
`Attendance`. A congregation archive of version 2.15 or older carries no status: restoring it imports
every programme as a draft.

## 8. Phasing

| PR | Content |
|---|---|
| 0 | Fixes found on the way (archive statuses and board configuration, pending notices, account deletion…) |
| 1 | Absences: table, backfill, dual write, readers switched |
| 2 | Absences contract: day-off events and template removed |
| 3 | Schedules expand: tables, backfill, dual write; archive format |
| 4 | Schedules read switch (no visible change) |
| 5 | Per-schedule publishing, event view, rights (D28, shipped; replaced by D54 in a later step) |
| 6 | Réglages: event kinds and schedule templates; board configuration (D29) |
| 7 | The kind's responsible (D54); group and text assignees; fields and the shaped form; multi-day kinds; repetitions; audiences; demo (D26) |
| 8 | Redesigned list and weekly calendar |
| 9 | Schedules contract |
| 10 | Kind rename and rule contract |

Design rounds on the canvas come before PR 5 and before PR 7. File by file:
[event-schedules-plan.md](./event-schedules-plan.md).

Each PR is followed by a deploy before the next one's migration ships.

## 9. Testing

- **Backfill:** every existing event and template maps to the expected schedules, statuses and
  responsibles; day-off events map one-to-one to absences (integration, on a scratch database).
- **Dual-write windows:** the previous image's queries return the same results on the expanded schema.
- **Publication:** publishing one schedule notifies only its assignees and leaves the others draft;
  board and dashboard show only published schedules.
- **Responsibility:** a schedule template's responsible may fill and publish only schedules made from
  it; bulk publish skips the others and reports them.
- **One programme per event:** a second programme schedule is refused by the database.
- **Recurring events:** the job and a series, and the previous image's job and the new one, never
  create a day twice (extend `recurring-events-race.integration.test.ts`); a day passed in a series
  deletes its event after a warning and is never refilled.
- **Untouched events:** the definition of §5.1a decides what moves without asking; prepared events
  move only when offered and accepted; deletions always warn first (D67). A time zone change re-anchors untouched
  events only; creating by hand on a day the job filled points to its event, never a duplicate.
- **Attendance:** deleting a schedule, or bulk-deleting programmes, never takes counts; attendance
  surfaces list events of counted kinds without a published schedule; a multi-day kind refuses an
  attendance kind (D23).
- **Audience:** an event for a group is invisible to a member of another group in every reader
  (list, calendar, dashboard, feed, board, search, event page) and visible to its members, the holders
  of its roles, its assignees, its kind's responsible and the people who prepare programmes; paper shows nothing of it (D80); a person moved to another group sees the other group's meetings at once.
- **Occurrences:** two rules of one kind on the same weekday each create their events; the unique
  index refuses a second event for an occurrence; a split never deletes another rule's meeting.
- **Rules:** validity respected (no event before `validFrom` or after `validUntil`); a change from a
  date splits the rule, moves the untouched events with their schedules, offers the prepared ones and
  never moves one with counts (D57, D67); a one-time change survives a later rule
  change; eight rules of one kind each extend their own events; a deleted event never returns; field
  values copy onto new events only; a multi-day rule creates Monday-to-Sunday events.
- **Assignees:** a duty holds exactly one of person, group or text.
- **Archive:** round-trip in the new format (version bump from 2.15); import of a 2.x archive into
  schedules and absences, attendance kept on its events.
- **E2E:** prepare and publish the duties before the programme; the board shows the duties alone, then
  both.

## 10. Open questions

None. Round B's last answers are D68–D72.

Decided last before round B: a schedule is a **« planning »** in the French UI (« Ajouter un planning »,
« Planning Services »); the spiritual one keeps « Programme ». English: « schedule ».
