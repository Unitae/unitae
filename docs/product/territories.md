# Territories

The territory module manages the congregation's geographic areas, assigns them to publishers, tracks building survey data, and provides statistics on territory coverage.

## Territory Types

Every congregation has three built-in types:

- **Door to door** — Residential territories, made from the homes found by the building survey.
- **Phones** — Phone witnessing, made from the same homes when they have phone numbers. The only type that can be turned on and off (see [Phones](#phones)).
- **Businesses** — Shops and offices, made from the businesses found by the building survey.

A congregation creates the others for its own ground: hotels, senior residences, markets, a port. See [Custom types](#custom-types).

Each territory has a number, a type, and optional notes.

### Custom types

Types are managed in **Settings › Territory types**. A type has:

- **A name**, which no other type of the congregation uses. A built-in type keeps its own.
- **A letter**, or two, which starts the number suggested for its territories: `H001`, `H002`. Two types never share one. It can no longer change once a territory of the type exists. Built-in types keep `D`, `P` and `C`.
- **How its territories are made**: [by entrance or by zone](#by-entrance-or-by-zone).
- **An entrance of its own in the building survey.** The person surveying says whether the building has one: yes or no, at most one per building. A type made by entrance always has it, since its territories are made from it. For a type made by zone it is optional and off at first: a market has no address to survey. It can't be turned off while buildings have one.
- **An assignment duration**, after which an assignment is overdue.
- **The roles that may receive it.** With no role chosen, any publisher may.

Creating a type changes nothing on buildings already surveyed: the new entrance is there to fill in at the next survey.

**Removing a type** removes everything that belongs to it: its territories, all their assignments, and its entrances in the building survey. The S-13 no longer counts those assignments, past years included. A territory still out is removed too, and leaves its holder's _My territories_. The buildings stay. Before anything is removed, the dialog gives the numbers of territories, of those still out and of surveyed entrances. It cannot be undone. The removal is refused while a campaign that has not ended covers only territories of this type, since a campaign left without territories would cover them all; an ended one that nothing else refers to goes with the type. Built-in types cannot be removed.

### Phones

With the type turned on, a congregation makes separate territories for phone witnessing. With it off, which is how a congregation starts, they are set aside, and door-to-door territories can be assigned with the _Phones_ [assignment type](#assignment-types) instead. No other type can. Its assignment duration applies in both cases.

### By entrance or by zone

In **Settings › Territory types**, each type is made one of two ways:

- **By entrance** (the default) — A territory is a list of entrances, picked one by one.
- **By zone** — A territory is a zone drawn on the map. Every entrance inside it that is active, surveyed and fit for the type belongs to it automatically, including those surveyed later; entrances are never added or removed by hand. This needs a base map (see [Maps](../self-hosting/maps.md)).

Everything else works the same for both: assignments, campaigns, statistics and the S-13 count the entrances a territory holds.

- One zone per territory, in one piece. Two zones of the same type cannot overlap; zones of different types can. An entrance on the edge two zones share goes to the older territory.
- An entrance without coordinates is in no zone.
- Changing how a type is made deletes nothing. Switched to zones, each territory keeps its entrances until its zone is drawn. Switched back, each territory keeps the entrances it had and its zone is set aside; choosing zones again gives the territories that have one the entrances inside it. A custom type whose entrance was never surveyed has no addresses to go back to: the page says so, and asks for the name of the entrance to survey.
- A type made by zone is drawn one territory at a time: _Create in bulk_ does not offer it.

These zones are the territories themselves. The coloured zones of the [Congregation map](#congregation-map) are landmarks printed on the cards, and hold no entrance.

## Personal Territory View

Every authenticated member can view their own assigned territories at `/me/territories` — no special role is required. This is the primary (and often only) territory interaction for regular publishers.

### Territory List

The personal list shows all territories currently attributed to the member as a card grid:

- **Territory number** and **type badge** (color-coded)
- **Quantity label** — e.g., _42 households_, _12 phones_, _8 businesses_, _3 entrances_ for a custom type
- **Status badge** — On time / due soon (the week before the due date, when its reminder comes) / overdue (from the due date on), as on the home page
- **Assignment indicators** — A pill with a phone icon appears for _Phones_ assignments, and an assignment that belongs to a campaign shows the **campaign's name** with a megaphone icon (see [Publishing campaigns](#publishing-campaigns)); the two are independent, so a phone assignment inside a campaign shows both. _Door to door_ — the default — shows no extra indicator. This mirrors the watermark on the printed territory card.
- **Due date** — Displayed as relative time
- **PDF download** — Download the territory card directly from the list

A week before a territory's due date, at 9:00 AM, its holder gets a reminder (not for a paused territory, nor one a campaign returns on its own before its due date); see [Notifications](notifications.md).

### Territory Detail

Clicking a territory opens a detail page with two tabs:

- **Territory** — Address cards adapted to the territory type:
  - _Door to door_: address, access sequence (intercom → keypad → doorbell), household count, open-morning and mailbox flags, notes
  - _Phones_: address, phone count, notes
  - _Businesses_: address, shop type label, notes
  - Custom types: address, notes
  - PDF download button for offline use
- **Map** — The territory's entrances as numbered pins (the numbers of the list) on the base map the instance serves (when it has one and the congregation turned the map on). Pointing at an entrance raises its pins; picking one opens its card on the map. Nothing asks for consent: no third-party service is called. Without a base map the list takes the whole width. See [Maps](../self-hosting/maps.md).

A territory made by zone always opens on the map of its zone. Its list of addresses is there too, unless the congregation turned it off in **Settings › Territories**; when the map isn't available, the list takes its place.

When entrances of the zone have a note (_Information for publishers_ in the survey), the map shows them in a panel, each with its address. Whenever that panel is closed, an orange button takes its place on the map: _Good to know for 3 addresses_. Picking an address shows that entrance on the map. On a phone or a tablet (below 1280 px) the notes open by themselves until the holder closes them or picks an address, and again on that device when a note is added, changed or removed. On a wider screen they are open from the start when the congregation hides the list; beside the list, which already shows them, they stay closed.

On a _Door to door_ or _Phones_ territory, a home nothing is known about says so in the list and on its card on the map, rather than showing an empty row. The page managers see does the same.

Assignment info (start date, return date with relative time, status, the _Phones_ method pill and the campaign-name pill when applicable) is shown above the tabs.

Members only ever see territories they currently have an active assignment for.

## Search and Filtering

Every territory list page — the main territory list, the attribution list, the _Available_ picker shown when assigning a new territory, the building survey list, and the split tool — shares the same search and filter row.

### One search box, several intents

A single search input recognises what you type:

- **A name** — `Pajot` or `Pajot Jean` matches a publisher's first or last name; the result is the territories that person is currently assigned to (on the attribution list, the matching attributions). Search is case-insensitive and accent-insensitive — `pajot` matches `Päjot`, `dupont` matches `Dupond`.
- **A territory number** — `D012`, `T-42`, etc.
- **An address or part of one** — `12 rue de la Paix`, `Rue Mouffetard`, `75011`. Matches the building's number, street, and postal code.
- **A neighbourhood or place** — `Bastille`, `Montparnasse`. Treated as a place hint when long enough or when prefixed with `@`.

You can also force the _place_ interpretation explicitly by prefixing your query with `@`, for example `@Bastille`. Useful for very short place names that would otherwise be read as a publisher name.

The little ⓘ button next to the search input opens a quick-reference popover with these examples (_How to search_).

### Proximity ranking (requires Google Maps)

When you type an address or a place name and a Google Maps API key is configured, Unitae resolves the location and sorts the territories by **Distance** from that point. The _Distance_ sort is selected as soon as the place resolves; the sort menu keeps the other orders available.

- Each territory's distance is measured to its nearest entrance or building with coordinates.
- If the place cannot be found, a notice says _Proximity search unavailable_ and the list falls back to the text search. Typing `@` without a place asks for one in the same way.
- Without a Google Maps API key, proximity is disabled and the popover says so; everything else keeps working.

Geocoded addresses are cached for 90 days — repeating the same search doesn't re-query the API.

### Active filter chips

Whenever you apply a filter (type, postal code, access type, group, status, search, etc.), the current value appears as a chip above the filter row. Each chip shows `Label : value` and a ✕ to drop _just_ that filter. The chip body is not clickable — only the ✕ is — so accidentally scanning the row doesn't wipe a filter.

A trailing _Clear all_ chip clears every filter (including the current page) and returns the list to its default view.

### Mobile

On phones, the _Filters_ button opens the secondary selects (postal code, type, access, etc.) in a panel, so the search input and the submit button stay prominent. The button shows how many filters are active.

## Admin Territory View

The admin territory detail page is the read-only counterpart to the editor. It is laid out as stacked cards on the left with the map on the right. On large screens the map sticks to the top of the viewport while the cards scroll past it.

Cards, top to bottom:

- **Information** — Territory number, type, and the right kind of quantity for that type (households / phones / businesses, or entrances for a custom type).
- **Notes** — Only shown when the territory has notes; gets its own card so longer notes stay readable.
- **Entrances** — One row per address. Each row shows the address and a kind-appropriate label (shop type for _Businesses_, household count for _Door to door_ and _Phones_, the name of its entrance for a custom type) and links to the building detail in a new tab.
- **Current assignment** — Either an empty state with an _Assign a territory_ button, or the current assignment shown with the publisher's initials, name and dates, and a progress bar tracking how much of the loan period has elapsed (the bar turns red when overdue). Edit and cancel buttons appear for managers.
- **History** — Table of past assignments with publisher name, start/end dates, duration, and type — or a friendly empty state when there is no history yet.

The page header carries previous/next arrows to step through territories of the same type ordered by number, a _Download PDF_ button, and (for managers) an _Edit_ button. The current filters from the list page are preserved as you navigate: list → view → edit → view → list keeps your selected type, postal code, and search visible.

## Territory Editor

When the instance serves a base map (`UNITAE_MAP_TILES`, see [Maps](../self-hosting/maps.md)), the territory edit page opens with a map beside the territory's column: its entrances, the free ones and those of the other territories of the same type, loaded as you move the map. On a phone, the map and the entrance column take the screen in turn. Without a base map, the column offers an address search instead (number, street or postcode), so the editor stays fully usable.

### Map markers

Each entrance is a dot. Its state shows by shape and icon, not by colour alone; clicking a dot opens its card with the one action that fits.

| Dot                                | Meaning                               | On its card                                            |
| ---------------------------------- | ------------------------------------- | ------------------------------------------------------ |
| **Filled, with a check**           | On this territory                     | Remove it                                              |
| **Filled, with a plus and a ring** | Will be added when you save           | Undo                                                   |
| **Dashed circle**                  | Free — on no territory of this type   | Add it                                                 |
| **Small grey dot**                 | On another territory of the same type | Take it, with what that territory will hold afterwards |
| **Red ring with an ×**             | Will be removed when you save         | Undo                                                   |

Red is reserved for "this will be removed", so you always know what is destructive.

### Tools around the map

- **Address search** (top-left) — Type a number, street, or postal code to find an entrance on the map. Use ↑/↓ to highlight a suggestion and Enter to jump to it.
- **Status** (under the search) — A spinner while entrances load, a hint when there are too many to show at once, and a _Retry_ button if a load fails. When creating a territory, a line says to click a free entrance.
- **Zoom and _Recenter_** (top-right) — _Recenter_ brings the territory back into view.
- **Legend** (bottom-left, on a wide screen) — What each dot means.
- **Grouping** — Zoomed out, nearby entrances become a disc with their count; click it to zoom in. From the street level on, each entrance shows alone.
- **Outline** — The territory's shape, drawn around its entrances as you add and remove them.
- Picking an entrance in the column brings the map to it.

### Drawing a zone

For a type made by zone, the editor draws instead of picking: place the corners one by one, and close the zone on its first point or with Enter. Then drag a point to move it, or a small point between two corners to add one. Near a neighbouring zone of the same type, a point goes to its corner or its side, so the two share an edge.

An edge can follow a road instead of a straight line. While drawing, _Follow the road_ acts on the last edge placed; while reshaping, click an edge first, beside its small middle point. The road shows as a dashed line until you apply it, and _Back to a straight line_ undoes it as long as nothing was drawn or moved since. The two corners move onto the road, up to 30 metres away, except a corner shared with a neighbouring zone. Streets come first, then footpaths and service roads when they are clearly shorter; never motorways, tunnels or railways. The edge stays straight when no road joins the two points, or when the way is more than three times the straight line. Two points can be up to 2 kilometres apart. The roads come from the instance's own base map: no other service is asked.

The panel lists what the zone will hold before you save, and the entrances that would leave or change territory. A zone that crosses itself or overlaps another of the same type is refused, naming the territory concerned. A territory that still has a list of entrances from before can start from a shape drawn around them.

### Pending changes

Map clicks build up in the right-side panel (additions, removals, reassignments) until you click _Save_. Saving applies everything in one shot — partial saves are not possible. The address list on the right also shows the same pending state inline (_Will be added to the territory_, _Will be removed from the territory_, _Will be taken from …_), so the saved list and the pending panel always agree.

If you change your mind, each row has its own undo.

Every cross-territory reassignment is recorded in the audit log so you can later trace who moved which address and when.

### Addresses without coordinates

Some addresses may not have geographic coordinates yet (for example if the address sync from open data has not run). They cannot appear on the map, so the editor lists them in the right panel, marked _No position_. You can still remove them from the territory from there.

## Assignments

An **assignment** is when a territory is given to a publisher for a period of time. A [ministry-school student](publishers.md#publisher-or-student) cannot receive one.

### Assignment data

- **Publisher** — The person assigned to work the territory
- **Territory** — The territory being assigned
- **Checkout date** — When the assignment begins
- **Return date** — When the territory was returned (blank while active)
- **Due date** — When the territory is expected back; past this date the assignment is considered overdue
- **Assignment type** — The kind of outreach (see below)
- **Notes** — Optional notes about the assignment

### Assignment types

The _Assignment type_ field is the **method** of working the territory:

- **Door to door** — Standard territory assignment
- **Phones** — Phone witnessing assignment. Offered for door-to-door territories, while the [_Phones_ type](#phones) is off

Campaign membership is a separate, orthogonal layer: an assignment belongs to a campaign when it is created while that campaign is active (see [Publishing campaigns](#publishing-campaigns)). A campaign assignment shows the campaign's name with a megaphone icon; since method and campaign are independent, a phone assignment inside a campaign shows both indicators.

The assignment type is surfaced in three places so the publisher always knows how to approach the territory: as a watermark on the printed territory card, as a pill (with a phone or megaphone icon) on the publisher's `/me/territories` list cards, and again on the territory detail page. _Door to door_ is the default and shows no extra indicator in any of these places.

### Assigning a territory

**Territory assignments › Assign a territory** lists the **Available** territories. **All** adds the resting ones, which can be assigned too. The order is by last assignment, or by **Least worked**: the territories that went out the fewest times this service year first. Typing `@` and an address sorts them by distance.

The panel asks for the publisher and the day the territory goes out. The due date follows the duration set for the type: 120 days for _Door to door_ and _Businesses_, 14 for _Phones_, unless the congregation changed them. Phone work on a door-to-door territory follows the duration of _Phones_.

- Only a publisher can receive a territory and, when its type is kept for some roles, only a publisher who holds one of them.
- The same publisher cannot hold the same territory twice over the same days.
- While a campaign runs, every assignment is made for it (see [Campaign mode](#campaign-mode)).

### Returning a territory

**Return…**, on the row or in the assignment, asks for the day it came back: not before it went out, and not in the future. The assignment stays in the history and counts in the S-13.

**Cancel the assignment…** is for a mistake: it erases the assignment from the history and from the S-13, as if the territory had never gone out.

When a publisher leaves the congregation, their territories are listed under **No holder**, to be given to someone else or returned.

### Rest

A returned territory rests before it is offered again:

| After | Rest |
| --- | --- |
| Door-to-door work | 90 days |
| Phone work | 15 days |
| Campaign work | The rest the campaign sets, 15 days when it sets none |

A resting territory shows the day it is free. The rest is advice: the territory leaves the **Available** view but can still be assigned from **All**. While a campaign runs, only the rest that follows campaign work counts.

### Deleting a territory

A territory can be deleted only if it was never assigned. After that it stays, since the S-13 and the history need it. Removing its [custom type](#custom-types) is the one exception: it deletes the type's territories with their history.

## Publishing campaigns

A **campaign** is a special preaching drive run over a defined period — a memorial invitation campaign, a convention invitation, a special-edition tract. Campaigns are run by the people who hold the _Can run territory campaigns_ permission (`CanManageTerritoryCampaigns`). They open the campaign list from the attributions page, through the **Campaigns** entry next to _Assign a territory_; the list shows each campaign's name, dates, scope, and state — _Planned_, _Running_, or _Ended_. Publishers never configure campaigns; they see the banner and work their campaign assignments like any other.

### Planning a campaign

A campaign has a name, optional notes, a **first and last day** (both inclusive — the last day is the campaign's last day; the form shows the resulting length), an optional **post-campaign rest period**, and an optional **scope**.

The scope is picked in a two-panel transfer list with search and bulk add/remove — click a territory to move it across. **No territory selected means the whole territory of the local congregation.** The scope can be edited while the campaign runs: territories added to an active campaign's scope go through the start behavior at that moment, removed ones go through the end behavior (without the holders' notice, which only the campaign's end sends).

Two option groups, presented as choice cards with their consequences spelled out, define how the campaign interacts with ongoing regular assignments. A live summary (_What will happen_) restates the chosen behavior before saving.

**At the start** — applies to open regular assignments in scope, under the label _Ongoing regular territory assignments_:

- **Pause them** (default) — they are paused: the publisher keeps the territory, its due date is frozen, and the territory becomes assignable within the campaign. An optional toggle (_Assign them for the campaign to the same publishers_) immediately re-assigns each paused publisher's territory to the same publisher as a campaign assignment.
- **Return them** — they are returned immediately; the territories become assignable within the campaign, and after the campaign the rotation starts from scratch.
- **Change nothing** — publishers keep working them, and those territories are **not** re-assignable during the campaign.

**At end** —

- **Return the territories still out for the campaign** (default on) — still-open campaign assignments are returned when the campaign ends; each holder gets one notice listing them (see [Notifications](notifications.md)).
- For the assignments the campaign paused (under _Paused assignments_, shown only with _Pause them_): **Resume them** (default — each publisher gets their territory back, with the due date pushed back by the time spent paused), **Keep them paused** (to be released manually), or **Return them**.

Once a campaign has started, its first day and its start options are frozen (the transition already ran); the last day, end options, rest period, name, notes, and scope remain editable.

### Campaign mode

While a campaign is active, **campaign mode** is on for the whole territories module:

- **No regular assignment can be created anywhere**, even outside the scope (the scope only limits the automatic start/end transitions). The assignment flow steers into the campaign instead: the availability picker and the new-assignment form show a campaign notice, the method choice is replaced by the campaign badge, and new assignments belong to the campaign.
- **A territory being actively worked stays out of the campaign**: any open, unpaused assignment blocks campaign assignment. Paused and returned assignments free the territory — so _Pause them_ and _Return them_ free their territories, while _Change nothing_ keeps them occupied.
- **Regular rest windows don't gate campaign work**: a territory resting from door-to-door or phone work is assignable in the campaign. Only territories recently worked _in a campaign_ keep resting (see below). Paused territories show a _Paused_ badge in the picker so the manager sees why the ground is available.
- A **banner** on the territories pages and on _My territories_ announces the campaign — amber with the date range (and a _Manage the campaign_ link) for managers, a shorter encouraging version for publishers, and a blue _Upcoming campaign_ variant for a scheduled campaign (or _starts today_ on its first day). The banner is dismissible per campaign for the current session and never shows on the campaign-management pages themselves.

Campaign assignments are **due when the campaign closes** (with auto-close on) or follow the regular method duration (with it off) — there is no separate campaign duration to configure. A campaign assignment shows the **campaign's name** with a megaphone icon; method and campaign are independent, so a phone assignment inside a campaign shows both indicators.

### Lifecycle

Campaigns are date-driven: a daily job activates campaigns whose first day has arrived and ends campaigns whose last day has passed, applying the configured behaviors. Saving a campaign whose first day has already arrived activates it immediately, and the campaign page offers a manual **End campaign** action that runs the same end behavior on the spot. At most **one campaign is active at a time** — campaigns with overlapping date windows are rejected — while non-overlapping future campaigns can be scheduled freely.

**Paused assignments** are still held by their publisher. On _My territories_ they appear in their own section, _Paused during the campaign_; they stop accruing lateness, and the attribution list shows them with a _Paused_ badge. A manager can release one early with the row's **Resume** action — the due date is pushed back by the time spent paused. Each campaign only ever resumes the assignments _it_ paused: leftovers kept paused by an earlier campaign are never touched by a later one.

The attribution list opens sorted by **Overdue**: territories whose holder has left come first, since nobody will bring them back, then the others by due date, most overdue first, and the paused ones last, since their clock is frozen. _Assigned_, _Number_ and, after an address search, _Distance_ remain available.

The campaign page shows the campaign's status, its configured behavior in prose, its scope, and the **territories worked** during the campaign — who holds each one, checkout and return dates, and the **percentage of the scope covered** — with an _Assign a territory_ shortcut while the campaign is active. Rows link to the assignment; territory numbers link to the territory.

After the campaign, its territories rest for the campaign's **rest period** (15 days when unset) from their return date before appearing as available again. The attribution list can filter by campaign (any, or a specific one) and by paused state. A campaign can be deleted only once it is no longer active and no assignment history references it; an active campaign must be ended first.

### Overdue tracking

When an assignment passes its due date without being returned, it is marked overdue. The territories list highlights overdue assignments so managers can follow up.

### S-13 export

Assignments can be exported in the **S-13 format**, the standard territory record used by congregations. The export is available as PDF and as Excel.

## Building Survey

Each territory contains **buildings** — individual addresses that publishers visit during field ministry. New addresses (manually created, edited, or bulk-imported from open data) are automatically classified as **inside or outside the congregation's territory** based on the boundary configured on the [Congregation map](#congregation-map) page. Without a boundary, every address with coordinates is considered in-territory by default.

### Building data

Each building record includes:

- **Address** — Number, street, and postal code
- **Coordinates** — Latitude and longitude (for map display)
- **Access type** — How you get into the building (intercom, keypad, exterior doorbell)
- **Door-to-door section** — Number of households, number of phones, number of self-employed professionals
- **Other information** — Whether the address contains businesses, or the entrance of one of the congregation's [custom types](#custom-types), and whether it is accessible for persons with reduced mobility
- **Prospecting date** — When the building was last surveyed
- **Notes** — Additional information about the building

### The building survey page

_Territories › Building survey_ lists the buildings, 50 per page, on the same search and filter row as the other territory lists (postcode, contains, access, position). Five views sit next to the search, each with its count:

| View                 | Holds                                                                                                                                                                                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Active** (default) | Every active building                                                                                                                                                                                                                                                                                 |
| **To check**         | Buildings to look at again, with every reason: never surveyed (created by hand), surveyed longer ago than the validity set in _Settings › Territories_ (_Building survey validity_), homes or phones to count, a way in to specify, active outside the territory for over 3 months, inactive inside it for over twice the validity |
| **New**              | Listed by the last BANO sync and never surveyed                                                                                                                                                                                                                                                       |
| **Missing**          | Active buildings the BANO listed before and its last sync did not: check on site, deactivate the ones that no longer exist. Buildings created by hand never show here                                                                                                                                 |
| **All**              | Every building                                                                                                                                                                                                                                                                                        |

A building sits in at most one of the three work lists (_Missing_, then _New_, then _To check_). The order is by address — numbers as they are read, 2 before 10 — by oldest survey, or by most recently added.

### What you can do with a building

| Action | What happens | Permission |
| --- | --- | --- |
| **Survey** | Records what is there: homes, businesses, ways in, the entrances of the custom types. **Save and next** goes on to the next building of the list | `CanRecordProspection` |
| **New building** | Adds an address by hand | `CanManageBuildings` |
| **Edit the address** | Corrects the number, the street or the postcode | `CanManageBuildings` |
| **Deactivate** | The building no longer counts among the active ones, and leaves the zones. Its survey and notes stay, and **Reactivate** brings it back. Works on a selection too | `CanManageBuildings` |
| **Delete…** | Deletes the building, its survey and the entrances only it had. An entrance it shares with another building stays. Cannot be undone | `CanManageBuildings` |
| **Sync…** | Reads the addresses of the open data again (France) | `CanManageBuildings` |

Deactivate a building that no longer exists rather than deleting it: the sync would list a deleted address again if the open data still has it.

There are two kinds of notes. **Information for publishers** is written per entrance and shown on the territory. **Internal notes** are for those who look after the territories, and never show there.

### Open Data Sync

For congregations in France, building addresses can be automatically imported from the national address database. See [Open Data Sync](../self-hosting/open-data-sync.md) for details.

## Split Tool

The split tool helps administrators create new territories from surveyed building data. It groups building entrances by type and lets you select which ones to include in a new territory. It opens from **Create in bulk** in the top bar of _Territories_, for whoever may plan territory splits (_Can use the territory split tool_).

### Available categories

| Category         | Selects entrances with                                     |
| ---------------- | ---------------------------------------------------------- |
| **Door to door** | Intercom, doorbell, or early-opening access code entrances |
| **Businesses**   | Commercial building entrances                              |
| **Phones**       | Buildings with phone numbers or late-opening access codes  |
| **Custom types** | The entrance of that type                                  |

Types [made by zone](#by-entrance-or-by-zone) are not offered.

The _Phones_ category is only visible if phone territories are enabled in settings.

### Workflow

_Create in bulk_ is the bulk counterpart of _New territory_: the same screen, built from the territory editor's pieces, that chains territories.

1. Open **Create in bulk** from the top bar of _Territories_.
2. Choose the type in the column; each shows how many free entrances it has. The map shows those free entrances.
3. Narrow the work with the filters (postcode, way in, street): they decide both the map's entrances and the counts, so several people can split at the same time, each a part.
4. Click the free entrances of the next territory (or add, from the column, the free entrances no map can show). The column lists them by street with the territory's content.
5. **Create T16** (the button shows the suggested number, which can be changed) creates the territory and checks the plan's territory limit. The page stays: the selection starts again, the next number is suggested, and _Created here_ lists the territories made during the visit.

If someone else took one of the chosen entrances, or the number, in the meantime, the creation is refused and says so; the selection stays. Without a base map, the entrances are found by number, street or postcode.

Only building entrances that are active, surveyed, fit for the type and not already in a territory of that type are offered.

## Maps

Unitae displays:

- **Interactive maps** on the personal territory view, a territory's page, the territory editor and the bulk creation tool — on a base map the instance serves itself (`UNITAE_MAP_TILES`, see [Maps](../self-hosting/maps.md)), with no third-party service
- **The zone's map** on the printed card of a territory made by zone, drawn by the server from the same base map
- **Where the territory is**, at the end of the PDF cards, drawn from the same base map in greys — over the congregation's zones, or its boundary when there are none (see [Congregation map](#congregation-map))

Maps are optional — all territory features work without them. See [Environment Variables](../self-hosting/environment-variables.md) for configuration.

### Map markers

A single visual language is shared across every on-screen map:

- **Read-only views** (personal view, admin view) use a **blue circle with a checkmark** — "this address belongs to the territory you are looking at." Green / grey / red are not used here because these views show only the territory's own addresses.
- **The map editor** adds the full state palette (blue / green / grey / red) — see [Territory Editor](#territory-editor) above.
- **PDF territory cards** keep their **yellow** marker. The on-screen blue identity does not apply to print: yellow is more readable on photocopies and stays distinct from the colored zones drawn on the same page.

## Congregation map

Open **Settings › Congregation map** to define how your congregation's preaching territory is drawn on the last page of every printed territory card, when the instance has a base map. The page hosts two related things:

### Boundary

A single shape that traces the **complete preaching territory of the congregation**. Whenever an address is added or imported into Unitae, Unitae checks whether it falls inside this boundary and tags the building as _inside_ or _outside_ the congregation's territory. That flag is what the building survey uses to decide which addresses to send publishers to.

If you don't draw any zones (see below), the boundary itself is shown as a dark gray outline on the last page of every printed territory card, so a publisher can still see where their territory sits inside the congregation.

### Zones

Named, colored shapes that **subdivide your congregation's territory** — for example one zone per neighborhood, district, or however your congregation is organized. Each zone has a name and a color. Zones are printed on the last page of every territory card so that, at a glance, a publisher can spot their assigned territory inside the congregation. When at least one zone is configured, the boundary is no longer drawn separately on the printed card (the zones already cover the same area).

### Editing the map

The page shows the instance's base map, reaching about ten kilometres beyond the congregation's area so the boundary can be drawn wider than the placed buildings. To create a zone or the boundary, click _Draw_, then click on the map to place each corner; click the first corner (or press Enter) to close the shape, _Undo the last point_ takes the last corner back, and Escape starts over. A line in the map recalls this while you draw. To change an existing shape, click _Edit shape_ on its row: drag a corner to move it, click a middle point to add one, right-click a corner to remove it. The other shapes fade while one is drawn or reshaped. To rename a zone or change its color, open its actions and choose _Name and colour_, then pick from the palette (or use the custom color picker).

Every delete action (a zone, or the boundary) asks for confirmation first. If you're in the middle of drawing or editing and click somewhere that would lose your work, Unitae warns you before throwing it away.

### Backup and restore (GeoJSON)

Two buttons in the page header let you export and re-import everything:

- **Export as GeoJSON** — downloads a single `.geojson` file containing all your zones and your boundary. Keep it as a backup, or use it to copy your congregation map to another congregation.
- **Import a GeoJSON file** — opens the file you exported earlier (or any GeoJSON file you've drawn in another tool like geojson.io, Google My Maps, or QGIS). Imported zones are added to your existing list; if the file includes a boundary, it replaces the current one.

Without a base map on the instance — or before the congregation has placed a building or imported a boundary, since the map opens around them — the map is hidden, but you can still use the import/export buttons to manage your congregation map by editing the `.geojson` file in another tool.

## Statistics

The territories module provides analytics on territory coverage:

- **Coverage metrics** — Which territories are assigned and which are available
- **Assignment frequency** — How often each territory is worked
- **Overdue rate** — Percentage of assignments that exceeded their due date
- **Monthly evolution** — Coverage trends over time
- **Rest period utilization** — Time between assignments for each territory
- **Ranked territories** — Territories ordered by activity level

Statistics follow the **service year** (September to August).

## Exports

- **S-13 report** — Standard territory record, as PDF or Excel
- **Territory cards** — Individual PDF cards per territory. By entrance: the list. By zone: the map of the zone, followed by the addresses that have a note, each with its note alone. When the congregation chose to print the list in **Settings › Territories**, the whole list follows instead; it also replaces the map when the map isn't available. Both end with the territory's position over the congregation's zones or boundary, when the instance has a base map. The holder and the due date are at the bottom of every page but that last one, and an address stays on the same page as its note unless the note is very long

## Permissions

Territories are governed by these permissions (the labels are the ones the app shows for each one):

| Permission                                 | Label in the app                                                  |
| ------------------------------------------ | ----------------------------------------------------------------- |
| `CanViewTerritories`                       | Can view territories and their details                            |
| `CanManageTerritories`                     | Can create, edit and delete territories                           |
| `CanViewTerritoryAttributions`             | Can view and export territory assignments                         |
| `CanManageTerritoryAttributions`           | Can assign, return and edit territory assignments                 |
| `CanManageTerritoryCampaigns`              | Can run territory campaigns                                       |
| `CanPlanTerritorySplits`                   | Can use the territory split tool                                  |
| `CanConfigureTerritorySettings`            | Can configure territory types and card overlays                   |
| `CanViewProspection`                       | Can view buildings and building survey lists                      |
| `CanRecordProspection`                     | Can record visits and edit building details                       |
| `CanManageBuildings`                       | Can add, archive, delete and sync buildings                       |

Viewing your own territories at `/me/territories` needs no permission. Cross-territory reassignments performed in the map editor are recorded in the audit log.

See [Roles and Permissions](roles-and-permissions.md) for the full list of permissions across all features.

## Related

- [Open Data Sync](../self-hosting/open-data-sync.md) — How to import building addresses from the French national database
- [Publishers](publishers.md) — The people who work the territories
- [Feature Overview](feature-overview.md) — See all features at a glance
