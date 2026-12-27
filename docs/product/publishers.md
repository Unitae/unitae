# Publishers

The publishers module manages congregation member profiles, organizes them into field service groups, and tracks monthly activity.

## Publisher Profiles

A **publisher** is a congregation member who participates in field ministry. The module also keeps **ministry-school students**: people who are part of the congregation and can be given meeting parts, but are not publishers yet. They have a list of their own, **Students**, beside the active, inactive and left publishers.

### Publisher or student

The first choice on the form, when creating someone and on their edit page, says which of three kinds they are:

| Kind | Meeting parts | Activity reports and territories | Appointment, anointed, pioneer service |
|---|---|---|---|
| **Ministry-school student** | Yes | No | No |
| **Unbaptized publisher** | Yes | Yes | No |
| **Baptized publisher** | Yes | Yes | Yes |

- A baptized publisher needs a **baptism date**, even an approximate one. A publisher without one counts as unbaptized: the list and the record show an **Unbaptized** tag, and the list can be filtered by baptism.
- A **baptized publisher does not become a student again**. Someone who is no longer one of Jehovah's Witnesses is marked as having left the congregation; Unitae does not record why.
- A baptism recorded by mistake is corrected by choosing **Unbaptized publisher**, once any appointment, the anointed mark and every pioneer enrolment have been removed.
- An unbaptized publisher can go back to being a student once every territory they hold is returned and any pioneer enrolment left on an older record is deleted. Their past reports are kept, and so is their group, though groups only list publishers.
- When a student becomes a publisher, their monthly reports are expected **from that month on**: the months before show no missing report on their record, in their group, on the activity page or on the dashboard. A report filed earlier still shows.
- Switching between student and publisher takes the *Can mark publishers left, returned, active, inactive, publisher or student* permission, and nobody can switch themselves. Recording a baptism only takes the right to edit publishers.

A publisher does not need a login. You can create a publisher profile without any login: they appear in attribution dropdowns, group rosters, and activity reports the same way. You can still record a contact email on the profile without giving them a sign-in account, and add a login later from the profile if they need one.

### Profile information

Each publisher profile includes:

- **First name / Last name**
- **Email**: an optional **contact** email address. This is a detail on the profile (used, for example, on the [emergency roster](#emergency-preparedness-information)), and is **separate from a login**. Filling it in does not by itself create a sign-in account. A login is added separately (see [Login](#login-optional)), though it prefills from this contact email. On the profile it shows as a `mailto:` link.
- **Phone / Address**: contact details
- **Date of birth**
- **Baptism date**
- **Gender**: male or female, used for gender-specific assignments
- **Publisher type**: reflects the publisher's pioneer service; set through appointments, not a dropdown (see [Pioneer service](#pioneer-service))
- **Appointment**: whether the publisher is an elder or a ministerial servant in the congregation
- **Anointed**: anointed status

### Publisher types

Every publisher has a **type** that reflects their current standing:

- **Publisher**: regular publisher (the default)
- **Auxiliary pioneer**: serves as a pioneer for a limited time, with a personal monthly hour goal
- **Regular pioneer**: full-time minister with an annual hour goal
- **Special pioneer**
- **Missionary**

You don't pick the type from a dropdown. It follows the publisher's **pioneer service**: a standing appointment changes the type for as long as it runs. A monthly enrolment does not change it (see [Pioneer service](#pioneer-service) below).

### Territory assignments

The publisher profile displays the list of territories currently assigned to the publisher. For each active assignment, the view shows:

- **Number**: the territory number (links to the territory view for members with the *Can view territories and their details* permission)
- **Type**: the territory type (Door to door, Businesses, etc.)
- **Checkout date**: when the assignment started
- **Status**: whether the assignment is on time or overdue

## Pioneer service

Only a **baptized publisher** serves as a pioneer: nobody else can be enrolled, from their record or from a monthly report. On an older record without a baptism date, an enrolment can still be stopped or deleted, not corrected: **Delete** stands in place of **Correct**.

Pioneers are managed from the **Pioneer service** section of the publisher's record, not from a type dropdown, so a publisher's type and their real appointments always stay in sync. There are two ways a publisher serves as a pioneer.

### Standing appointment

A lasting appointment: **regular pioneer**, **special pioneer**, **missionary**, or **continuous auxiliary pioneer**. You choose the type and the start month, and the appointment runs until you stop it. While it's active, the publisher's type reflects it and the section shows it with **Correct** and **Stop the service** (you pick the last month). Stopping it returns the publisher to *Publisher*.

The **continuous auxiliary pioneer** option only appears when your congregation has enabled it in [Settings → Publishers](settings.md#publishers). Some congregations use a standing auxiliary status, others only the month-to-month form below.

### Monthly auxiliary enrolment

The classic auxiliary form: enrol a publisher for a **single month** with a **personal hour goal** (typically 15 or 30 h). A publisher signs up at the start of the month and their report lands at the end. A monthly enrolment does **not** change the publisher's standing type. It applies to that one month only, and you can remove it if it was added by mistake. It's always available, whatever the continuous auxiliary setting.

The month is this month, the next, or **Another month**: a past month can be enrolled too, for example while catching up on past reports. The goal offered is the congregation's auxiliary rate for that month's service year, or the reduced 15 h.

A past month can also be enrolled from its report. When a publisher manager files or changes a report as **Auxiliary pioneer** for a month with no enrolment, the report panel asks for the goal (the congregation's rate or 15 h), and saving records the one-month enrolment with the report. Without the right to manage publishers, the report is filed at the congregation's rate and no enrolment is created. Once the enrolment exists, it decides the month's type and goal; correct or delete it from the record.

### Goals, and seeing who's enrolled

Each pioneer type has a **default monthly hour goal** (regular ~50 h, auxiliary 30 h, special and missionary ~100 h), set congregation-wide under [Settings → Publishers](settings.md#publishers). A monthly auxiliary enrolment can override it with a **per-person** goal (15 vs 30 h).

Because an enrolment is recorded separately from the hours report, a pioneer shows on the roster **before** their report arrives: an auxiliary who has signed up but not yet reported appears with *Report pending*, with the goal known and the hours still empty.

## Publisher Groups

Publishers are organized into **groups** (field service groups). Each group has:

- **Name**: the group's display name
- **Address**: meeting location for the group
- **Group overseer**: the group's overseer (typically an elder)
- **Assistant**: the group's assistant
- **Members**: publishers assigned to the group

Groups help organize field service and track activity at the group level.

- **Choosing the group overseer and assistant**: they are chosen among the brothers still in the congregation who are elders or ministerial servants, and who do not already lead another group. Choosing someone moves them into the group they lead: a group overseer or assistant always belongs to their own group. While they lead it, their last appointment cannot be removed on their edit page: choose another overseer or assistant for the group first. Nor can they be marked as left.
- **The groups list**: each group with its address, its group overseer and assistant, its publishers (and how many are inactive) and, for whoever may see the activity, last month's reports: filed out of expected, and how many are missing (publishers added after the month owed none, and the group page counts the same way). A line above the list counts the active publishers in no group and links to them. The publishers list's group filter has a **No group** choice.
- **Managing members**: anyone with the permission *Can create groups and appoint their group overseers* adds and removes publishers on the group's edit page, and can place them while creating the group. The picker says which group each publisher is in. Additions and removals wait for **Save** with the rest of the form, and are saved together: if one cannot be made, nothing is saved and the form says why. A publisher who is added leaves the group they were in. The group overseer and the assistant cannot be removed from the group they lead, and the publisher form cannot move them to another group either; change the group’s overseer or assistant first.
- **Reports on the group page**: for whoever records the group's activity (its group overseer and assistant, and anyone with the permission *Can record monthly activity*), each publisher's row shows a dot per month for the last six ended months: report filed, irregular (did not preach), or no report, and the status of the month being collected. Each dot and status opens that month's report, or a new one. The publisher's name opens their record for anyone with *Can view publishers and groups*; for the group's overseer or assistant without it, the name opens the report of the month being collected. A filed report opens only for those allowed to correct it (anyone with *Can edit and delete recorded activity*, or the group's own overseer and assistant). Months before the publisher was added show no expected report. A missing report for the month being collected reads **No report**, with **Enter** in its place on hover, and on a touch screen always. In a narrow table (a phone, a tablet, or a laptop with the report open beside the list), two columns remain: the name, with the six dots and the labels under it, and the month.
- **Labels on the group page**: beside a publisher's name (under it in a narrow table), only when there is something to act on: since when they are inactive, new in the congregation (for three months after their arrival, for the welcome visit), and their first baptism anniversary (from 11 to 13 months after the baptism). The month of the last pastoral visit has its own column when the table is wide enough, once a visit is recorded for someone in the group. Missing emergency information shows as a siren after the name, and a line above each table counts the people concerned (only for those allowed to see emergency information).
- **Arrival date**: the publisher form records when someone arrived in the congregation. It starts at today for a new publisher, and stays empty for members recorded before. A member marked as returned after more than a year away gets the return date as their arrival date.
- **Pastoral follow-up**: only the date of the last pastoral visit is kept: no history, no notes. Anyone with *Can view publishers and groups* sees it, and so do the group's overseer and assistant. Anyone with *Can manage publishers* and the group's overseer and assistant record or clear it, from the publisher's record (**Pastoral follow-up** card) or, on a computer, from the icons that appear on the publisher's row on the group page.
- **Inactive publishers on the group page**: the group page lists inactive publishers in a table of their own, below the others. They stay in the group, but the board's field service groups document leaves them out.
- **Overseers' own group**: the group overseer and the assistant can open their own group's page, with its members and their monthly activity, even without permission to view publishers. It appears as **My group** in their menu.
- **Deleting a group**: from the group's menu on the edit page or on the groups list, choose **Delete the group**. The confirmation says how many publishers will be left without a group; their reports stay.

## Lifecycle: present, inactive, left, anonymized

Publishers (and ministry-school students) have four independent lifecycle states:

- **Present**: the default. Appears in selectors, attribution dropdowns, group rosters, and activity prompts.
- **Inactive**: the publisher is still in the congregation but has reported "did not preach" for six consecutive monthly activity reports. They keep their group membership, role assignments, and full visibility for elders and managers, but they are hidden from the public-facing display board (group rosters and pioneer lists) and excluded from the active-publisher count in stats. The flag is set automatically when the sixth consecutive missed-preach report is filed, and is reviewed whenever a report says they preached, with or without hours: inactivity means six months in a row without preaching, so a report for a month in the six months before the inactive month or later (entered late, corrected, or simply the next one) moves the inactive month to the seventh month after their latest report where they preached, or clears the flag when that month is still to come. An older report leaves the flag alone. A publisher manager can also set it by hand (e.g. for a publisher who moved or is on long-term illness leave), with **Mark as inactive** and **Mark as active** in the **…** menu of the publisher's record. **Mark as inactive** asks from which month, the current one by default, so inactivity years old can be recorded when a congregation starts with Unitae; the S-1 counts the publisher as inactive from that month. The month is refused when it is in the future, less than seven months after the person's baptism (they are active in the month they are baptized, and six months without preaching come before the inactive month), before their birth, or less than seven months after a report saying they preached; the refusal names the earliest month allowed. Once inactive, **Change the month of inactivity** corrects it; the audit log records the change. An amber **Inactive** badge appears next to the publisher's name while this state is active. *Note*: a missing monthly report does not count toward the streak. Only an explicit "did not preach" entry filed by the elder does.
- **Left**: marks the person as no longer part of the congregation. A group's overseer or assistant is refused until someone else has that role. They disappear from publisher-facing lists and the system stops asking for their monthly activity. Past data (attributions, activity reports, group history) is preserved untouched. Reversible: marking them as returned brings everything back as it was, except that after more than a year away the return date becomes their arrival date.
- **Anonymized**: a permanent scrub. Name, contact details and emergency contacts are erased from the record, while activity reports are kept without a name for congregation statistics. Irreversible.

The publishers list has four views: **Active**, **Inactive**, **Students** and **Left**. Students are never shown as inactive, since they file no reports; an inactive publisher who becomes a student is inactive again if they go back to being a publisher. A student can be marked as left like anyone else, and is then listed under **Left**.

Inactive and left are orthogonal: a publisher can technically be both, though the UI only surfaces the "left" controls in that case. On return, the previous inactive flag is preserved.

Anonymization happens in two ways:

- **Automatically**: a daily job runs at 03:00 UTC and anonymizes members who left more than six months earlier and have not come back. The six months is the code's default, and the app has no setting to change it. The publisher's record shows the date it will be anonymized from, and coming back before then loses nothing. Someone still recorded as a group's overseer (marked as left before the app refused it) is anonymized too: their group shows a deleted user until another overseer is chosen. The person's login account goes with the record: closed, its e-mail, name, password, roles, second factor, calendar link and devices erased. The congregation's last administrator keeps their account until there is another one.
- **By hand**: in **Settings → Users**, the account's menu offers **Anonymise…** (for anyone with *Can anonymise a person’s account and record*). Mark someone as left first, then anonymize once you've decided you no longer need their identifying data.

## Emergency-Preparedness Information

Congregations can record, per publisher, the information needed to react quickly in a crisis:

- **DPA card up to date**: whether the publisher's advance medical directive is current
- **Survival backpack ready**: whether their emergency "go bag" is prepared
- **Emergency contacts**: a list of people to reach about the publisher, each with a **name**, a free-text **relationship** (family member, neighbour…), and a **phone number**

This appears as an **Emergency** card on the publisher's profile, and is edited from a dedicated **Emergency information** page.

### Who can see and edit it

Access comes from two independent sources, combined:

- **Group overseer and assistant**: automatically get to view *and* edit the emergency information of the members of **their own group**, with no extra permission needed. A group overseer can keep their own group's data current without holding any broader publisher permission.
- **Congregation-wide permissions**: *Can view emergency information* and *Can edit emergency information* grant the same access across the whole congregation, typically for the coordinator or secretary. The view permission is read-only; the edit permission can also change the data.

Administrators can do everything, as always.

### Emergency rosters (PDF)

Two printable PDF rosters collect the emergency data in one place:

- **Whole-congregation roster**: every publisher's emergency data, reachable from the publishers list through **Emergency roster**. Requires *Can view emergency information* or *Can edit emergency information*.
- **Per-group roster**: a single group's emergency data, reachable from the group page. Available to the congregation-wide viewers and editors, and to that group's overseer or assistant.

Each roster lists the publisher's contact details (phone, address, contact email), DPA card and backpack status, and their emergency contacts.

### Privacy

Emergency contacts are third-party personal data. They are erased automatically when a member is [anonymized](#lifecycle-present-inactive-left-anonymized).

## Activity Tracking

Monthly field service reports are recorded for each publisher. The activity area lives under an **Activity** entry in the sidebar (and the command palette) and has two tabs: **Reports**, the month-by-month entry list below, and **Pioneers**, the [pioneer monitoring roster](#pioneer-activity-monitoring). Both need the permission *Can view field service reports and exports*.

### Activity Records

Each monthly record includes:

- **Month / Year**: the reporting period
- **Hours**: hours spent in field ministry
- **Bible studies**: number of Bible studies conducted
- **Pioneer service**: the pioneer type for that month, taken from the publisher's active enrolment (see [Pioneer service](#pioneer-service))
- **Preached** or **Did not preach**: whether the publisher preached that month
- **Notes**: optional notes

Recording needs *Can record monthly activity*; editing or deleting a recorded report needs *Can edit and delete recorded activity*.

### Irregular and inactive publishers

The monthly activity list highlights publishers whose most recent report indicates they did not preach (red row, "irregular"). When a publisher accumulates six such reports in a row, they are automatically marked **inactive** (see [Lifecycle](#lifecycle-present-inactive-left-anonymized) above) and the row switches to a muted gray with a small "Inactive" pill. The next time a report says they preached, the inactive flag clears silently and the row goes back to its normal style.

### Theocratic Year

Activity statistics follow the **theocratic year**, which runs from September to August (not January to December).

## Pioneer Activity Monitoring

Beyond the month-by-month list, the **Pioneers** tab gives service overseers a dedicated view to answer one question: *is each pioneer on pace to reach their service-year goal, and if not, who needs help first?* It works over a whole **service year** (September to August), with a year selector to look back.

### The pioneers roster

At the top, a **distribution bar** summarizes how many pioneers are on track, at risk, or behind, alongside the congregation's cumulative hours against the prorated target. Below it, pioneers are split into two sections.

**Regular / special pioneers and missionaries** are measured against an **annual** goal, prorated to how long they've been enrolled this year, and sorted most-at-risk first. Each row shows:

- The pioneer's **name**, group, and how many months they've been enrolled
- Their **type**
- A **status** badge: *On time*, *At risk*, or *Behind*, carrying the plain-language pace ("18 h ahead", "22 h behind", "On pace") measured against the target for the months elapsed so far
- **Hours** to date vs. the target to date (e.g. "312 / 350 h")
- A **trend** sparkline of monthly hours, with the target monthly rate drawn in as a reference line

Extra signals on top of pace:

- A **Report overdue** chip appears when the latest expected month hasn't been filed past the reporting grace window. An overdue report nudges the status one level worse, but never turns a genuine surplus into "behind".
- Rows for pioneers more than a month behind are tinted.
- At the very start of a service year, before there's enough data, rows show no verdict yet rather than a misleading one.
- A pioneer who has stopped pioneering (their latest report is back to regular publisher) is marked **Concluded** with their final standing, and drops out of the risk counts.

**Auxiliary pioneers** are shown separately and are **informational only**, with no on-track or behind verdict. An auxiliary's goal is an individual, per-month choice (the standard 30 h, or a reduced 15 h) that the app can't know, so the section just shows the hours and the standard 30 h reference and leaves interpretation to the overseer. Their rows carry *Report pending* while a month is still owed.

Filters (search, status, type, group) narrow the roster. On a phone the tables become stacked cards.

### Pioneer detail on the profile

Each pioneer's profile has an **Activity** section showing:

- A chart of monthly hours (bars) and cumulative hours (line), with the target rate as a reference line
- Hours to date, the annual goal, the **hours needed per month to finish**, and the recent 3-month average
- A projection at the recent pace, plus the warning *Unlikely at current pace* when the required rate is far above the type's normal rate
- Their Bible-studies trend

Regular (non-pioneer) publishers keep a simpler activity section without the pace chart.

### How the goal and pace are computed

- The goal is a **monthly hour rate per pioneer type**, multiplied out over the service year. Built-in defaults: regular pioneer **50 h/month** (600/year), auxiliary **30 h/month**, special pioneer and missionary **100 h/month** (the last two are placeholders meant to be overridden).
- Proration is by **enrollment span**: a pioneer enrolled since September is measured against the full year, and one who started mid-year gets a prorated goal. Missed months *inside* the span still count against the goal. Only a genuinely late start reduces it.
- A **stop-and-restart gap** does not count against the goal: if a pioneer pauses (reverts to regular publisher) for a few months and then resumes, those in-between months are excluded from the enrollment span instead of being treated as a shortfall.

### Editing pioneer goals

Goals can be tuned per service year and per type in **Settings → Publishers** (see [Settings](settings.md#publishers)). This needs *Can set annual pioneer hour goals*, or *Can edit congregation settings*. A type with no override falls back to the built-in default, and past service years' goals can't be edited.

### Dashboard widget

Users with the permission *Can view field service reports and exports* also see an **at-risk pioneers** card on their [dashboard](dashboard.md#at-risk-pioneers): the count of pioneers currently behind for the service year, linking straight to the roster.

## Reports and Exports

Exports need *Can view field service reports and exports*.

- **Individual PDF reports**: activity report for a single publisher
- **Batch PDF export**: all publisher reports as a ZIP file
- **Yearly Excel export**: full year activity summary for all publishers in a spreadsheet
- **Emergency rosters**: whole-congregation or per-group PDF of [emergency-preparedness information](#emergency-preparedness-information)

## Login (optional)

A login is a separate sign-in account tied to a publisher's profile, distinct from the profile's [contact email](#profile-information). Adding a contact email does not create a login on its own; you add one explicitly. From the profile page, you can:

- **Add a login**: set the login email (prefilled from the contact email if one is present) and send the publisher a password-reset email. They'll be able to log in to the app afterwards.
- **Remove login**: delete the login account but keep the profile. The publisher remains in all lists and reports; they just can't sign in anymore.

The two operations don't affect each other's data: you can change the email or remove the login without losing attribution history, group membership, or activity reports.

## Permissions

These permissions govern the publishers module. Each is named as the authorisation screen shows it:

- Can view publishers and groups
- Can create and edit publishers, and link their accounts
- Can mark publishers left, returned, active, inactive, publisher or student
- Can create groups and appoint their group overseers
- Can view field service reports and exports
- Can record monthly activity
- Can edit and delete recorded activity
- Can set annual pioneer hour goals
- Can view emergency information
- Can edit emergency information

Administrators can do everything, as always. A group's overseer and assistant have the group-scoped access described above without any of these permissions.

See [Roles and Permissions](roles-and-permissions.md) for the full list of permissions across all features.

## Related

- [Territories](territories.md): territory assignments are linked to publishers
- [Feature Overview](feature-overview.md): see all features at a glance
