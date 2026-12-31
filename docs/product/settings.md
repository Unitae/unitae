# Settings

The **Settings** area is where the people who run the congregation's Unitae configure the congregation, manage who can sign in and what they can do, and run data-level tasks like exports and imports. Most members never need to open it.

Settings is one area with a column of parts on the left, grouped as **Congregation**, **Access**, **Data** and, on the hosted service, **Account**. Each person sees only the parts their permissions open (named below as the roles page describes them), and the area opens on the first of them. Settings appears in the sidebar and the command palette only for someone who can open at least one part. On a phone, Settings stays a list of its parts, and each part has a way back to it.

Every part that saves a form shows a save bar once something changed, and confirms with a short message once it is saved. Leaving a part with unsaved changes asks first.

## General

The congregation's display name, its language, its time zone and its custom domain. A Passwords section sets whether new passwords are checked against known data breaches: “Off”, “Elders and people in charge”, or “Everyone”.

Permission required: _Can edit congregation settings_.

## Publishers

- **Pioneer goals** — the monthly hour goal for each pioneer type (regular, auxiliary, special, missionary), per service year. This is the target the [pioneer activity monitoring](publishers.md#pioneer-activity-monitoring) roster measures pioneers against. Each type has a built-in default (50, 30, 100 and 100 h/month). Change a type to override it for the chosen service year, or use its “Reset to … h” button to go back to the default. Only the types you changed are saved, and past service years are read-only.
- **Continuous auxiliary pioneer** — enables the standing auxiliary appointment. When it is off, only month-to-month auxiliary enrolment is offered (see [Publishers → Pioneer service](publishers.md#pioneer-service)). Turning it off while people are enrolled tells you who they are first.

Permission required: _Can edit congregation settings_, or _Can set annual pioneer hour goals_ for the goals.

## Event types

What each kind of event is: the midweek meeting, a cleaning week, the Memorial. One list of every type, each opening in a panel beside the list (over it on a phone). A type holds:

- **Information**: name, colour, and its length, a time of day or whole days. Its days and hours are not kept here: they are the type's [repetitions](events.md#repetitions), set on **Meetings › Recurring events**.
- **Default times**, prefilled on new events.
- **Custom fields**: place, room, format and similar answers, each with its own type (text, long text, choice, link, date or person), and whether the board's documents show it.
- **Attendance**: whether its events are counted in meeting attendance. A type lasting several days is never counted.
- **Default audience**: who the type's events are for, unless one of them is restricted.
- **Person in charge**: a role whose holders create the type's events, change them, change their type and delete them, without any right over their schedules. None by default: then only those who manage meetings do. “Other event”, the type of one-off events, takes none.
- **Schedule templates it starts with**, in order. A template marked as filled in the event form has its duties given with the event itself.

“Other event”, the type behind one-off events, can be renamed and adjusted but not deleted, and keeps its audience. A type with attendance recorded on its events cannot be deleted. Deleting any other type deletes its events and their schedules, past ones included, after a dialog saying how many, and who is told.

Permission required: _Create and configure event types and schedule templates_. The type's person in charge may edit that type only.

## Schedule templates

What a schedule holds, and who answers for it: one list of every schedule template, each opening beside the list with its name, its person in charge (the role, and who holds it today), the event types that use it, and what it holds: a programme's parts by section, a part held in several rooms shown with its rooms, with the time per section and in total; or the services, with the roles allowed on each. A section is renamed from its actions menu (“Rename”), never to a name another section carries; it goes once its last part does. The template's rooms are declared in its “Rooms” panel, and a part's rooms are picked with “Where” (see [Rooms](events.md#rooms)). A part's row says “with a second speaker” when its part type has that slot. A part's section is picked among the template's (“No section”), with no order field: a part moved goes to the end of its new section, and one moved out of any section to the end of the programme. The parts move at once: each part outside any section, and each section with all its parts, among the others; a part within its section. On a wide screen by its move handle (dragged, or with the keyboard: Space, the arrows, Space); on a phone through “Reorder the parts”, with “Move up” and “Move down”, each move said. A duties template's services move the same way (“Reorder the services” on a phone). Every reorder is recorded in the audit log on the schedule template. A part or a service opens in the same panel (“←” or Escape goes back; on a wide screen a counter such as “4 of 16” walks the parts in the list's order); what is open stays in the address. Changes reach the meetings created afterwards; schedules already created keep theirs. The person in charge and their assistants fill, publish and change the schedules made from it, on every meeting.

Permission required: _Create and configure event types and schedule templates_.

## Part types

The kinds of part a programme is made of: what the person doing it is called, whether the part has a second person (its second slot), whether a visiting speaker may give it, and the message used to share the assignment. A built-in type keeps its catalogue wording until you change it. A custom type can be deleted while no part uses it.

Permission required: _Can create, edit and delete events_ to edit; _Can create and configure event types and schedule templates_ is enough to see them.

## Territories

How the territory module behaves:

- **Allowed postal codes** for the open-data sync (which addresses get imported).
- **Building survey validity**: how long a survey stays valid.
- **Display**: whether _My territories_ shows the map or the list of addresses, whether the printed card of a zone lists its addresses, and whether accessible entrances are marked.

Permission required: _Can configure territory types and card overlays_.

## Territory types

The list of the congregation's territory types, each opening in a panel beside the list (over it on a phone): the three built-in ones, then those the congregation created. A type holds its name and letter, whether its territories are made by entrance or by zone, its entrance in the building survey, how long an assignment lasts, and the roles that may receive it. The _Phones_ type has a switch; a custom type can be removed, with everything that belongs to it. See [Territories › Custom types](territories.md#custom-types).

Permission required: _Can configure territory types and card overlays_.

## Congregation map

Draw the congregation's preaching perimeter and its named, coloured zones, or import them from a GeoJSON file (see [Territories](territories.md) for what they print on). The perimeter decides which addresses are inside the congregation's territory. Importing a file warns before it replaces a perimeter already drawn.

Permission required: _Can configure territory types and card overlays_.

## Visiting speakers

The visiting-speaker registry, in two tabs: **Lists received**, the lists other congregations send, and **Our list**, the speakers this congregation offers to others. The candidates for Our list are the members of the organization chart roles picked under “Candidates for our list”; you tick who goes on it, and the page names the role in charge of the list. A list received is read here only. How a visiting speaker is used in a programme is described in [Events](events.md#external-speakers).

Permission required: _Can edit congregation settings_.

## Users

The accounts that sign in. The list shows each person with the roles their account holds, how many more their publisher record gives them, and a state column: invited, two-step verification on, deactivated, or anonymised. Search and quick views narrow the list.

An account opens as a page:

- **Sign-in**: name and email address. An account linked to a publisher record takes its name from the record.
- **Roles**: roles held by the account itself, ticked on or off, then kept with **Save**, like the rest of the page. Roles that come from the organigram or the record are shown with where they come from.
- **Security**: two-step verification, with its reset; the password, with a link to set a new one (or the invitation sent again, for an account never used); and the person's data to download.
- **Actions**: deactivate, anonymise, or delete the account.

A new user is created with a name and an email address only; roles are given afterwards. An administrator's account can only be changed by an administrator. Nobody can deactivate, demote, anonymise or delete their own account. The last administrator can never be removed.

Permission required: _Can create, edit and remove user accounts_ to change; _Can view user accounts and their roles_ to read them.

### Deactivate, anonymise or delete

Three actions close an account. They do not erase the same things:

| | **Deactivate** | **Anonymise…** | **Delete the account…** |
| --- | --- | --- | --- |
| Signing in | Refused until the account is active again | Refused for good | Refused for good |
| The account | Kept as it is | Name, e-mail, password, roles, links and devices erased | Removed |
| The linked publisher record | Unchanged | Anonymised too: name and contact details erased, open territories returned that day | Unchanged |
| Activity reports | Unchanged | Kept, without a name | Unchanged |
| Can be undone | Yes, with **Active account** | No | No |
| Use it when | Someone should not sign in for now | Someone asks for their data to be erased | Someone no longer needs to sign in, but stays in the congregation |

- Anonymising is refused while the person is the overseer of a group: choose another overseer first.
- The consents of an anonymised person are kept for two years, withdrawn, as proof.
- An account without a publisher record loses its absences when it is deleted.
- **Remove the login…**, in the menu of a publisher's record, deletes the account the same way and keeps the record.
- Someone who leaves the congregation is **marked as left** on their record rather than anonymised by hand. Their record and their account are then anonymised automatically after six months, unless they come back (see [Lifecycle](publishers.md#lifecycle-present-inactive-left-anonymized)).

Anonymising needs _Can anonymise a person’s account and record_, and deleting needs _Can permanently delete a user account_.

## Roles and permissions

What each role allows. Pick a role in the list to tick its permissions, grouped by area. Built-in roles are shown with their built-in grants, and the administrator role cannot be narrowed. Roles are created, renamed and given to people from the organization chart, a person's record or their account. This page is for what roles allow.

For the full conceptual picture, see [Roles and Permissions](roles-and-permissions.md).

Permission required: _Can choose which permissions a role grants_.

## Import and export

A full backup of the congregation in a `.unitae` file, and its restoration: useful for moving between Unitae instances, taking a manual backup, or restoring data after an incident. An export can include the uploaded files. Past exports stay available for download for 30 days, then their file is deleted. An uploaded archive is deleted once imported, or the night after a day when it was not. An import first analyses the file and shows what it holds, then brings it into the congregation once confirmed: accounts and territories already there are updated, the rest is added. Progress shows on the page while a job runs.

See [Data Transfer](data-transfer.md) for what's included and the import-conflict workflow.

Permission required: _Can export a full congregation archive_ to export; importing needs _Can import a congregation archive_ and _Can do anything in the congregation_.

## Audit log

Sensitive actions in the congregation are recorded with who did them, when, and what they touched: sign-ins, rights, data, deletions and changes across every module. The log shows the last 30 days by default. You can also pick the last 7 days, 3 or 12 months, all time, or chosen dates, always counted in the congregation's time zone. Filter by action (grouped as the modules are) or search for a person by name or email address. A line opens its detail, with the full date and what the action recorded.

Permission required: _Can edit congregation settings_.

## Subscription

On the hosted service, the subscription opens the billing portal.

## Related

- [Roles and Permissions](roles-and-permissions.md) — How permissions are bundled into roles and assigned
- [Data Transfer](data-transfer.md) — Export and import the congregation
- [Security](security.md) — How user data, passwords, and the audit log are protected
