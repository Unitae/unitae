# Roles and Permissions

Unitae lets you decide, precisely, who in the congregation can see what and who can change what. Two ideas work together:

- **Permissions** are the small units of access, for example _Can manage territories_, _Can upload documents to the board_, or _Can view publishers and groups_. There are 48 of them, each tied to one feature. Their names are the sentences the authorisation screen shows.
- **Roles** are named bundles of permissions you assign to a person, for example _Elders_ or a role you create for a post in your congregation. A person can hold several roles and gets the union of their permissions.

You can keep things simple and stick to the built-in roles, or you can create your own roles when the built-ins don't fit how your congregation is organised.

## Built-in roles

These roles ship with every congregation. Most are identity roles: the system assigns and removes them automatically from the person's record (publisher flag, baptism date, sex, appointments, pioneer service). You don't manage their membership by hand.

| Role                 | Who gets it                                                                          |
| -------------------- | ------------------------------------------------------------------------------------ |
| Members              | Everyone in the congregation's list who has not left                                 |
| Ministry-school students | Someone in the list who is not marked as a publisher                             |
| Publishers           | Anyone marked as a publisher                                                         |
| Baptized             | Publishers with a baptism date                                                       |
| Brothers             | Baptized publishers whose record is marked male                                      |
| Sisters              | Baptized publishers whose record is marked female                                    |
| Anointed             | Baptized publishers marked as anointed                                               |
| Elders               | Baptized men appointed as elders                                                     |
| Ministerial servants | Baptized men appointed as ministerial servants                                       |
| Pioneers             | Baptized publishers in a standing pioneer service (a continuous appointment, not a single-month enrolment) |

A few things worth noting about how membership is computed:

- **Brothers and Sisters** are baptized publishers. A student or an unbaptized publisher is in neither, whatever their record says about being a brother or a sister.
- **Members** and **Ministry-school students** let you address people who are not publishers yet. A ministry-school student can be given a part without being a publisher. Which one someone is, is chosen on their edit page: see [Publishers](./publishers.md#publisher-or-student).
- When someone is **marked as left** the congregation, every identity role is removed automatically. When they return, the roles come back from their stored record.

Two more built-in roles are granted by hand, not from the record:

- **Administrator** is the system role that carries _Can do anything in the congregation_. It cannot be narrowed, so give it to a small number of trusted people only.
- **Coordinator of the body of elders**, **Secretary** and **Service overseer** are the posts of the **Congregation Service Committee**. Each post is a personal role with one holder, named from the organization chart. Naming someone else in a post replaces the holder, and the outgoing holder loses the post's permissions at once.

Built-in roles come with no permissions attached, with one exception: **Publishers** is given _Can view the information board and its documents_ when the congregation is set up. Every other built-in role grants nothing until you tick permissions on it. Their main job is to let you **target communications and assignments**, for example restricting a board section so only elders can see it.

If you want a built-in role to actually grant access (say, give every elder the right to approve board documents), open the role in **Settings → Roles and permissions** and tick the permissions you want it to carry.

## Custom roles

You can create as many roles of your own as you need. A custom role has:

- A name (and an optional description, useful for explaining the role to other admins)
- A type: a **team** (people in charge, assistants and members) or a **personal role** (one holder, with assistants allowed)
- An optional note printed under it on the organization chart shown on the information board
- Any combination of the permissions
- The people who hold it: anyone in the congregation, with or without an account

To create a role, use **New role** on the organization chart, either under a role of the chart or outside it. Then pick what it allows in **Settings → Roles and permissions**. People in charge and assistants of a team, or the holder of a personal role, are named in the role's panel on the organization chart. A team's members are ticked in the **Teams** tab.

A custom role is renamed, retyped or deleted from its panel with **Edit**. Built-in roles cannot be renamed or deleted, because the system depends on their identity. A role cannot be deleted while it is the only one reserving a board section, a territory kind, or a part or service of a template or upcoming program: deleting it would open those to everyone, so the panel lists them first.

## The 48 permissions

Permissions are grouped by area of the app. Each one is independent: a permission to change something does not include the permission to view it, because deletes and bulk actions live on their own pages. A few permissions are inert without another one, and the authorisation screen tells you so. Nothing is granted automatically and nothing is blocked:

- _Can assign, return and edit territory assignments_ needs _Can view publishers and groups_.
- _Can assign and remove people on parts_ needs _Can view publishers and groups_.
- _Can use the territory split tool_ needs _Can view territories and their details_.
- _Can correct the attendance of any meeting, at any time; every correction goes to the log_ needs _Can view meeting attendance: averages, history and exports_.
- _Can choose which permissions a role grants_ needs _Can view roles and their members_.

### Administration

- Can do anything in the congregation

### Information board

- Can view the information board and its documents
- Can upload documents, and edit or delete their own
- Can approve documents and make them visible
- Can reorder, move and bulk-edit documents
- Can create sections and choose which roles see them
- Can configure auto-generated board documents

### Territories

- Can view territories and their details
- Can create, edit and delete territories
- Can view and export territory assignments
- Can assign, return and edit territory assignments
- Can run territory campaigns
- Can use the territory split tool
- Can configure territory kinds and card overlays
- Can view buildings and building survey lists
- Can record visits and edit building details
- Can add, archive, delete and sync buildings

### Publishers

- Can view publishers and groups
- Can create and edit publishers, and link their accounts
- Can mark publishers left, returned, active, inactive, publisher or student
- Can create groups and appoint their group overseers
- Can view field service reports and exports
- Can record monthly activity
- Can edit and delete recorded activity
- Can set annual pioneer hour goals

### Emergency

- Can view emergency information
- Can edit emergency information

### Meetings

- Can view programs and assignments
- Can create, edit and delete events
- Can assign and remove people on parts
- Can publish and unpublish programs
- Can create and configure event types and schedule templates
- Can see when others are unavailable
- Can view the visiting speakers registry
- Can add and edit visiting speakers
- Can enter the attendance of the meeting under way, until midnight
- Can correct the attendance of any meeting, at any time; every correction goes to the log
- Can view meeting attendance: averages, history and exports

### Settings

- Can view user accounts and their roles
- Can create, edit and remove user accounts
- Can view roles and their members
- Can create, rename and delete roles
- Can choose which permissions a role grants
- Can edit congregation settings
- Can export a full congregation archive
- Can import a congregation archive
- Can permanently delete a user account
- Can anonymise a person’s account and record

Hand the Administrator role, which carries _Can do anything in the congregation_, to a small handful of trusted people.

## How a person ends up with a permission

The flow is:

1. The person holds one or more roles: identity roles are assigned automatically, the others are granted by an admin.
2. Each role carries a set of permissions.
3. The person's effective permissions are the union of all their roles' permissions.

So to give someone access to a feature, you don't grant the permission directly. You put them in a role that already has it, or create a new role that does.

## Responsibilities on meetings

Besides permissions, a role can be named for a meeting's content:

- each **schedule template** can name a **person in charge** role. Its holder and assistants fill in, publish and change the schedules made from that template, on every meeting, without the broader meeting permissions;
- each **event type** can name one too. Its holder and assistants create, change and delete that type's events and manage its repetitions. They have no rights over the schedules of those events.

This is useful for delegating one program (for example the midweek meeting) without handing over the rest. Changing the event types and schedule templates themselves, in Settings, needs _Can create and configure event types and schedule templates_; for an event type, being its person in charge is enough to edit that type. See [Events](events.md#who-may-do-what) for who may do what.

## Default access

People who have no roles assigned still have a small baseline:

- They can see and edit their own profile
- They can record their own absences
- They can subscribe to their personal calendar feed
- If their record is linked to a publisher, they can open **My territories** and see the territories assigned to them, without any permission

Everything else, including viewing the information board or the publishers list, requires the matching permission.

## Related

- [Display Board](display-board.md): section visibility and the information board permissions
- [Territories](territories.md): the territory and building survey permissions
- [Publishers](publishers.md): the publisher, group and activity permissions
- [Events](events.md): the meeting and visiting speaker permissions
- [Settings](settings.md): where to assign roles and create new ones
- [Security](security.md): how access checks are enforced
