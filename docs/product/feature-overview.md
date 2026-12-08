# Feature Overview

> Unitae's interface is available in French and English. UI labels in this documentation are shown in English.

## Dashboard

The dashboard is the personal homepage every member sees after logging in. It is organized around intent: _who am I_, _what needs my attention_, and _what's the general state of things_.

- **Hero greeting** — Large personalized welcome with the member's name and current date, plus quick action buttons (plan absence, assign territory for managers)
- **Urgent strip** — Conditional section surfacing up to 3 time-sensitive items: imminent assignments, overdue/due-soon territories, day-off conflicts, and unread documents — sorted by priority, hidden when nothing is urgent
- **My territories** — Currently assigned territories with color-coded due-date status (on time, due soon, overdue). Clickable — links to personal territory view
- **Next meeting** — Next scheduled meeting (an event whose type is counted in attendance) with the member's highlighted programme parts and service roles
- **Latest documents** — Most recent display board documents with unread indicators
- **My absences** — Upcoming absences with a nudge when nothing is planned, a quick `+` button, and clickable rows
- **Admin onboarding checklist** — Getting started card for administrators with setup progress tracking
- **Error resilience** — Each widget loads independently; a failure in one does not affect the others

See [Dashboard](dashboard.md) for details.

## Virtual Display Board

The display board is a digital notice board where congregation administrators can share PDF documents and live data views with all members.

- **Collapsible sections** — Organize documents into named sections with custom ordering; sections collapse/expand with persisted state
- **Visibility scheduling** — Set _Visible from_ and _Visible until_ dates to control when documents appear
- **Highlighting** — Pin important documents to a distinct "Featured" section at the top of the board
- **Status badges** — New, Unread, and Updated badges on document thumbnails to communicate freshness at a glance
- **View tracking** — See which members have viewed each document
- **Dynamic documents** — Live views of publisher groups, pioneer lists, meeting programmes, event lists, duty tables and weekly agendas alongside uploaded PDFs, with preview summaries on cards
- **In-app PDF viewer** — Embedded viewer that works on all major browsers and on mobile devices
- **File replacement & versioning** — Replace a document's PDF while preserving previous versions
- **Thumbnails** — Auto-generated first-page preview thumbnails for PDF documents

See [Display Board](display-board.md) for details.

## Territories

Manage the congregation's geographic territories and track assignments to publishers.

- **Personal territory view** — Every member can view their assigned territories at `/me/territories` with HTML entrance cards, PDF download, and interactive map — no special role required
- **Unified search** — A single search input across every territory list handles publisher names, territory numbers, building addresses, postal codes, and neighbourhoods. Case- and accent-insensitive. Type an address (or `@Bastille`) and, with a Google Maps API key configured, the results are ranked by distance from that point — with a _Distance_ column and a _Sans coordonnées_ tail for territories with no geocoded address. See [Search and Filtering](territories.md#search-and-filtering)
- **Territory types** — Door to door, Universities, Businesses, Phones, Hotels
- **Map-driven territory editing** — When the instance serves a base map, managers edit a territory by clicking its entrances on the map (free, on the territory, on another one, added, removed — told apart by shape, not colour alone) with an in-place address search, grouping while zoomed out, and an atomic Save that audits each cross-territory reassignment
- **Attributions** — Assign territories to publishers with start, end, and late dates
- **Publishing campaigns** — Plan special drives (memorial invitations, convention campaigns) with dates, a territory scope, and configurable start/end behavior for ongoing assignments; while a campaign runs, assignments go into the campaign and a banner announces it. See [Publishing campaigns](territories.md#publishing-campaigns)
- **Building prospection** — Maintain a database of individual buildings with address, entrance type, and prospection data
- **Open data sync** — Automatically import building addresses from the French national address database — see [Open Data Sync](../self-hosting/open-data-sync.md)
- **Maps** — Territory maps, the territory editor and _Créer en lot_ on a base map served by the instance itself (no third-party service), light and dark; Google Maps only for PDF map pages and the address proximity search (optional, server side)
- **Card overlays & perimeter** — Draw colored zones and a territory boundary that print on every territory card; useful for orienting publishers in unfamiliar areas
- **Statistics** — Coverage metrics, attribution frequency, overdue rates, monthly evolution
- **Exports** — S-13 report, PDF territory cards (with optional map page), CSV export

See [Territories](territories.md) for details.

## Publishers

Track publisher profiles, organize them into groups, and record field service activity. Profiles are the system's representation of the people in the congregation; logins (with email and password) are a separate, optional layer — you can keep an offline publisher in the system without giving them an account, and you can give a circuit overseer a login without making them a congregation member.

- **Profiles** — Personal information, publisher type (publisher, auxiliary pioneer, regular pioneer, etc.), appointment status
- **Ministry-school students** — People who attend the school but aren't yet declared publishers appear in the same list and can be assigned to programme parts
- **Field service groups** — Organize publishers into groups with a responsible and a deputy
- **Activity tracking** — Monthly records of hours, studies, and pioneer service, under a dedicated _Activity_ area with _Publishers_ and _Pioneers_ tabs
- **Pioneer activity monitoring** — A service-year roster that measures each pioneer against a prorated hours goal, sorts them by risk (on track / at risk / behind), flags overdue reports, and surfaces pace, trend, projection, and "hours needed to finish" on the publisher's own profile — with an at-risk-pioneers widget on the dashboard and editable per-year goals in settings
- **Emergency-preparedness information** — Record each publisher's DPA-card and survival-backpack status plus a list of emergency contacts, print whole-congregation or per-group emergency rosters, with group responsibles able to maintain their own group's data
- **Reports** — Yearly activity Excel export, individual PDF reports, batch ZIP export, emergency rosters
- **Lifecycle** — Mark someone as left when they move away (reversible, data preserved); auto-flag inactive publishers after 6 consecutive missed-preach reports so they drop off the public display board without losing visibility for elders; anonymise later for GDPR compliance

See [Publishers](publishers.md) for details.

## Events & Programme Management

Manage the congregation's calendar and what is prepared for it: meetings, duties and the people assigned to them.

- **Event types** — What a kind of event is (midweek meeting, Memorial, cleaning week): its length, default times, custom fields, colour and the schedules it starts with
- **Repetitions** — A weekly rhythm for an event type (its weekday, hours and the days it is in force); each repetition creates its events two months ahead
- **Multi-day and whole-day events** — A cleaning week, a convention or a visit, from Monday to Sunday
- **Schedules** — The programme and any number of duty schedules for one event, each a draft or published on its own
- **Schedule templates** — Shared models of a programme or a duty schedule, with their parts or duties, reused across event types
- **Custom fields** — Place, room, format and similar answers, shown on the board's documents, on screen and on paper
- **Audiences** — An event for everyone, or for chosen publisher groups, roles and people
- **Publisher assignments** — Assign speakers, readers, duties, publisher groups or free text, with a card showing availability, conflicts and rotation history
- **Parallel parts (rooms)** — Hold a part in several rooms at the same time, each with its own speaker. See [Events](events.md#rooms)
- **Publishing** — Schedules start as drafts; publishing one tells its assignees only. Events themselves are always visible to the people they are for
- **Event documents** — The event list, a rotation schedule of duties by week and a weekly agenda, as printable board documents. See [Display Board](display-board.md#event-documents)
- **Conflict detection** — Absences flag assignments in real time and retroactively, and block an assignment made during an absence
- **Responsibility delegated** — A person in charge for a schedule template fills and publishes its schedules, and a person in charge for an event type creates its events, without the full programme permission
- **Absences** — Members record their upcoming absences so programme organizers can plan accordingly
- **External speakers** — Maintain a registry of guest speakers (with congregation, phone, notes) and pick from it when assigning a programme part — kept separate from regular publishers
- **Personal calendar feed** — Each member can subscribe to their own assignments and absences from any calendar app (Apple Calendar, Google Calendar, Outlook…) via a private iCalendar URL managed from My account → Profile. See [Calendar Feed](calendar-feed.md)

See [Events](events.md) for details.

## Notifications

Unitae sends email notifications to keep members informed about relevant events.

- **Debouncing** — Rapid events (e.g., several documents uploaded in succession) are grouped into a single digest email
- **Cancellation** — Deleting a document cancels the pending "new document" notification
- **Preferences** — Users can enable or disable notification types individually or by category

See [Notifications](notifications.md) for details.

## Data Transfer

Export and import congregation data for migration, backup, or restoration.

- **Export** — Download a `.unitae` archive containing all congregation data, with options to include uploaded files and audit logs
- **Import** — Upload a `.unitae` archive with automatic conflict detection and resolution
- **Runs in the background** — Large exports and imports run in the background with progress tracking

See [Data Transfer](data-transfer.md) for details.

## Settings

Configure the congregation and manage users.

- **General** — The congregation's name, language, time zone and password rules
- **Publishers** — Pioneer goals per service year, and the continuous auxiliary pioneer option
- **Event types, schedule templates and part types** — What each kind of event is, the schedules it starts with, the parts and duties those schedules hold, and the kinds of part
- **Territory settings** — Allowed postal codes for open data sync, assignment durations, who may take each territory kind, phone territory toggle
- **Users** — Create, edit, and deactivate user accounts, give them roles, and see each account's state
- **Roles and permissions** — What each role allows; roles themselves are created and given from the organigram
- **Import and export, audit log** — A full backup of the congregation and its restoration, and the log of sensitive actions
- **Carte de l'assemblée** — Draw your assembly's overall preaching territory and its named/colored zones on the instance's base map (or import them from a GeoJSON file). The perimeter decides which addresses are inside the assembly's territory; the zones are printed on every territory card to help publishers locate themselves

See [Settings](settings.md) for the full list of what you can manage there, and [Roles and Permissions](roles-and-permissions.md) for how access control works.

## Privacy & GDPR

Unitae manages religious affiliation data, which is special category data under GDPR Article 9. Built-in tools help congregations comply with European data protection regulations.

- **Data export** — Users can download all their personal data as JSON from My account → Privacy. Admins can export any user's data from the user management page (Articles 15 & 20)
- **Right to erasure** — Admins can anonymize user records, replacing all personal data with non-identifiable values while preserving historical reports for statistical integrity (Article 17)
- **Consent gate** — Users must explicitly consent to data processing on their first login before accessing the application
- **Consent management** — Users can view and withdraw their consents at any time from My account → Privacy; a dialog first explains that the app cannot be used without the data-processing consent
- **Privacy policy** — Built-in `/privacy` page explaining data collection, purposes, legal basis, retention periods, sub-processors, and data subject rights
- **No third-party cookies** — Every map on screen comes from the instance itself, so nothing third-party loads in the browser and no cookie consent is asked
- **Audit logging** — Audit trail for login, data export, anonymization, consent changes, user creation, and password operations
- **Log PII obfuscation** — Email addresses and personal data fields are automatically obfuscated in application logs
- **Data retention** — Automated cleanup of expired password reset tokens and old withdrawn consent records on a recurring schedule
- **Deletion ledger** — All anonymization operations are recorded for backup reconciliation

## User Experience

Unitae includes several features to make the app feel responsive and polished:

- **Command palette** — Press `Cmd+K` (Mac) or `Ctrl+K` to search and navigate to any page instantly. Permission-aware — only shows pages the user can access
- **Navigation progress bar** — Thin animated bar at the top of the screen during page transitions
- **Breadcrumbs** — Hierarchical navigation on all nested pages with back buttons
- **Submit feedback** — All form submit buttons show a spinner and disable during submission to prevent double-clicks
- **Unsaved changes warning** — Edit forms warn before navigating away with unsaved modifications
- **Debounced search** — Live search-as-you-type with clear button on list pages (publishers, board sections, documents)
- **Offline indicator** — Banner appears when the network connection drops
- **Relative time** — Dates shown as _3 days ago_ or _in 2 weeks_ with absolute date on hover
- **Sticky table headers** — Column headers stay visible when scrolling long tables
- **Persisted page size** — Table pagination remembers the preferred number of rows per page
- **Entrance animations** — Subtle fade-in animations on page headers and dashboard cards
- **Friendly error pages** — Status-specific pages (page not found, access denied, server error) with a retry button

## Coming Soon

Unitae is under active development. Planned features and improvements are tracked in the [GitHub issues](https://github.com/Unitae/unitae/issues).

## Related

- [Security](security.md) — How data isolation and authentication protect your congregation
- [Self-host Unitae](../self-hosting/getting-started.md) or [use managed hosting](../managed-hosting/getting-started.md) — Ready to get started?
