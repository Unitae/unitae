# Dashboard

The dashboard is the **Home** page every member sees after signing in. It is a personal overview, organised around three questions: _Who am I?_ (the greeting), _What needs my attention?_ (the Needs attention list), and _What is the state of things?_ (the cards). Each card shows only what the signed-in person is responsible for or is scheduled for: a card appears when the person holds the right or the responsibility behind it, never for read access alone.

## Hero Greeting

The page opens with the date of the day and a large greeting, “Hello,” followed by the first name on the account (or the member record of the account, when it has one). A sign-up admin, who gives no name, sees “Hello” alone.

Under the greeting, a line summarises what needs attention: “Nothing to handle”, or the number of things to handle.

### New

The **New** menu in the header (a “+” beside the greeting on a phone) offers the creations the viewer may make, in the order of a week's work:

- **New absence** — the absence form (everyone with a member record)
- **Assign a territory** — the territory assignment form (the viewer may assign territories)
- **New event** — the event form (the viewer manages programs, or answers for an event kind)
- **New publisher** — the publisher form (the viewer manages publishers and their lifecycle)
- **Upload a PDF** — the board upload form (the viewer may upload board documents)
- **New role** — the organization chart, with the new-role form open (the viewer may manage roles)

The menu only lists what the destination page would accept, so it never sends someone back.

## Getting started

When an administrator (someone who can do anything in the congregation) opens the dashboard of a congregation that is not fully set up, a **Getting started** checklist appears under the greeting, above the cards. It lists what is still to do, out of five steps:

- **Create my record** — the account is linked to a member record of its own
- **Add publishers**
- **Create field service groups**
- **Give access to other people in charge** — another account besides the administrator's
- **Set up territories**

A step leaves the list as soon as it is done. Anyone holding a right beyond board access, administrators included, is also asked to **Turn on two-step verification** while it is off; for someone who is not an administrator, that step is the only one the checklist holds. The checklist is closed for good with **Dismiss**: the dismissal is stored on the account, so it follows the person to every browser. It disappears by itself once every step is done. A demo copy of a congregation never shows it.

## Needs attention

A list of time-sensitive items drawn from across features, under the heading “Needs attention”. It is always shown, so an empty list reads as good news rather than as a missing block: when nothing is pending, it says “Nothing to handle right now”. Items come first from the viewer’s own assignments and territories, then from the responsibilities they hold (events, groups). The first five show; **Show N more** opens the rest.

| Priority | Item | When it appears | Leads to |
| -------- | ---- | --------------- | -------- |
| 0 | You are assigned to a part | One of the viewer's parts on a published schedule, for an event within three days, whatever the event's type | The program viewer for that meeting on the board, the same link as the assignment e-mail; none without the board right |
| 1 | Territory overdue | A territory the viewer holds has reached its return date | The territory's page |
| 1 | You are assigned during an absence | An absence of the viewer overlaps an event where they are assigned (published schedules only). Shown in red | The absences page |
| 2 | Absence conflicts to resolve | Someone on a program the viewer answers for has an absence overlapping a part (only with access to programs) | The programs list, prepared for conflicts |
| 2 | Unassigned parts | An event within the next seven days has parts with no one assigned, for those who may fill them | The event |
| 3 | You will soon cover a service role | A service role of the viewer, for an event within three days | The program viewer on the board; none without the board right |
| 3 | Group reports missing | The group the viewer oversees or assists is missing reports for the month being collected | The group's page |
| 4 | Territory due soon | A territory the viewer holds is due within the week (from tomorrow to seven days ahead) | The territory's page |
| 5 | Unread documents | At least one board document the viewer has not opened | The board |

Each item is a clickable row with an icon and a relative date (an item with no destination shows the same, without a link); its icon is coloured by urgency (red, amber or teal).

### Needs attention and the notifications

The list and the [notifications](notifications.md) (the bell, the e-mails and the pushes) answer two different questions, and neither stands in for the other:

- **Needs attention** shows what is to be done **now**. Nothing is stored: each item is worked out again from the state of things every time the page opens, and it leaves the list as soon as the situation is settled (the territory returned, the slot filled, the reports in). Reading it changes nothing.
- **A notification** tells that **something happened**. It is kept: behind the bell for 90 days, read or not, even once the situation is settled since. Settling the situation does not remove it, and reading it does not settle anything.

Where both speak of the same thing, they use the same dates. A territory is **due soon** from a week before its due day, the morning its reminder comes, until the day before; from its due day on it is **overdue**. Days are counted in the congregation's time zone, and the due day is the one entered, wherever the congregation is. The home page, **My territories** and the reminder all follow this rule.

## My territories

Shows the territories the member currently holds: assignments with no return date set, and not paused for a campaign (a paused territory is still held, but its clock is frozen). Each territory shows:

- **Territory number** — the identifier (e.g., _T-12_)
- **Due date** — the expected return date, as relative time (e.g., _in 2 weeks_, _3 days ago_)
- **Status badge**:
  - **On time** — more than a week remains
  - **Due soon** — a week or less remains, the week its reminder announces
  - **Overdue** — from the due date on

Territories are sorted by due date, most urgent first. Clicking one opens the [personal territory view](territories.md#personal-territory-view). A **View my territories** button opens the full list at `/me/territories`. The card is shown when the member holds a territory or has held one; otherwise it stays hidden. A member with no territory at the moment sees guidance saying that their territory servant will assign territories to them.

## Next meeting

The first upcoming **meeting** of the congregation is headed by its name and its date. A meeting is an event whose type is counted in attendance (midweek, weekend or counted separately). Field service, other events, multi-day types and events without a type are not meetings: they never appear here, and their assignments are listed under [My upcoming assignments](#my-upcoming-assignments) instead.

The card shows the parts of the meeting's published schedules, grouped by section, with who holds each one. The viewer's own parts are highlighted. Each open part reads “Unassigned”; a holder who is away reads “Absent”. Where the viewer may fill the meeting, an **Assign** link is shown, and absence conflicts appear only for them. Those who read the program see the card and go to the program; those who read only the board see it when the board shows that program, and go to the board. A meeting with no parts reads “No parts on the program”.

## My upcoming assignments

Shows the parts and service roles the member holds over the **next four weeks**, soonest first, up to five, whatever the event. Where the [next meeting](#next-meeting) shows one meeting's whole program, this card follows the member's own assignments further out, so a member can prepare a talk or a demonstration well ahead.

Each row shows:

- **Assignment name** — the part or role
- **Role badge** — the part's own label for the speaker or the reader, or **Service** for a service role
- **Meeting and date** — the event it belongs to and its date
- **Topic** — shown when the part has one
- **Your group** — when the assignment is given to the viewer's group

Each row links to the program viewer for that meeting on the board, the same link the assignment e-mail points at (the board itself when the meeting has no programme document). Only [published schedules](events.md#schedules) count: assignments on drafts do not appear. When nothing is scheduled, the card says “No upcoming assignments”. A **View the program** button opens the [board](display-board.md) when there are assignments. Without the board right, the rows show the same details with no link, and the button is not shown: the viewer may not open the board. A **Turn on** prompt offers to get assignments in the calendar, until the member subscribes (see [calendar feed](calendar-feed.md)).

## Responsibilities

These cards are for the people whose responsibility they show. Each is built from its own figures and carries a shortcut to its page.

- **Events** — the next four weeks of programs: how many parts are unassigned, and which events have drafts. It appears for those who view programs. **New event** and **View events** are offered, as the programs allow.
- **Territories** — the figures for the congregation: territories out for work, their share of all territories, and a month-on-month trend. **Assign** appears for those who may assign. It is shown to those who can view territory assignments.
- **Group** — for the overseer or assistant of a group: its publishers, the baptism anniversaries and new arrivals to welcome, its inactive publishers (since when), the emergency records still incomplete, and the reports of the month being collected. **Enter a report** (while reports are missing) and **View the group** both open the group's page, where its overseer and assistant enter the month's reports.
- **Publishers** — for those who keep the roll: the active publishers and the arrivals and departures since September, the start of the service year, with **View publishers**.
- **Activity** — for those who follow the reports: the month being collected, how many groups have not reported, and the reports received against those expected. It also holds the [pioneers behind pace](#at-risk-pioneers). **Enter a report** opens the activity page on the month being collected, for those who may record activity.

### At-risk pioneers

Inside the **Activity** card, those who follow the reports see the pioneers who are **behind pace** for the current service year. It gives the count (e.g., _2 pioneers behind_), and, under it, the most-behind ones with their hour deficit (e.g., _-12 h_). Names and deficits appear only to those who may open a publisher page; for everyone else, the count alone. The card links to the [pioneers roster](publishers.md#pioneer-activity-monitoring) through **View pioneers**, for those who may open it. When no pioneer is behind, the card stays quiet.

Meetings under way also get an attendance card, right under the greeting and above the Getting started checklist, for those who enter or correct the counts of the meeting. It is described in the [events](events.md) product page.

## My absences

Displays the member's next three upcoming absences, with short dates (e.g., _24 Apr 2026 — 2 May 2026_). Each row opens the absences page. The **+** button in the card header opens the new absence form.

If no absence is planned in the next two months, the card asks the member to fill in their coming absences. When there are none to show, a **Plan** button opens the absence form. The **View my absences** button appears only when there are absences to browse.

## Recent documents

Shows the five most recently added documents on the [board](display-board.md), uploaded PDFs and live documents alike. Each row shows the title (in bold while unread), when it was added or updated, and a dot for an unread one. Clicking a row opens it in the board viewer. The card also counts the unread documents, the same count the board shows. A **View the board** button opens the board; **Add** opens the upload form when the viewer may upload. Only documents within their visibility window appear.

## Resilience

Each card loads its own data on its own. If one fails (for example after a temporary network problem), only that card shows the message “Unable to load this information.” and the rest of the page keeps working.

## Layout

The page adapts to the screen size:

- **On a phone** — a single column. The greeting and the **+** menu come first, then any attendance card and the Getting started checklist, then the Needs attention list, the viewer's own cards, and the responsibilities.
- **On a tablet** — the viewer's own cards flow into two columns.
- **On a wide screen** — the responsibilities and the congregation's cards (next meeting, recent documents) take the wide column, and the viewer's own cards sit beside them. The layout uses only the blocks the viewer has, so it never leaves an empty column.

## Related

- [Display Board](display-board.md) — the board's documents, live documents and sections
- [Territories](territories.md) — how territory assignments and tracking work
- [Events](events.md) — programs, schedules and assignments
- [Roles and Permissions](roles-and-permissions.md) — the access rules behind each card
