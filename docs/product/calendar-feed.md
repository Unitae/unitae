# Personal Calendar Feed

Every member can subscribe to their own programme assignments and absences from any standard calendar app — Apple Calendar, Google Calendar, Outlook, Fantastical, etc. — without keeping Unitae open. The feed is private to that member and updates automatically as assignments change.

## What's in the feed

- Programme parts the member is assigned to, including the second person of a part that has one
- Duties given to the member, or to a group they belong to, with the group's name
- Absences the member has recorded
- Private events whose audience includes the member

An assignment's title starts with what the member does, since a calendar on a phone cuts titles short. A part reads the name the part gives the slot the member holds, then its subject, or its name when it has none (“Student · Starting a conversation”, “Reader · Watchtower Study”). A prayer has no slot name, and a name that repeats the slot shows once (“Chairman”). A duty shows its name, then the event (“Conductor · Field service meeting”), or the event alone when the member's group holds it (“Cleaning week”), its name and the group then in the notes.

The notes are written to the member, what they need first. For a part: the event and its section, then who they prepare it with (and what the part calls that person's slot), how long it lasts, and the room when the meeting runs several rooms, then the note left on the assignment. For a duty their group holds: the group and the duty's name. Each ends with a short word (“Enjoy preparing!”, “Thanks for your help!”) and a link to the meeting's programme on the board, which calendar apps also show as the event's link. Whatever the assignment does not have is left out.

Only assignments on [published schedules](events.md#schedules) appear in the feed. An assignment on a draft schedule stays invisible until the schedule is published — at which point the calendar app picks it up on its next refresh.

The feed contains all future events plus events from the last three months. Anything older is dropped to keep calendar apps responsive.

## Subscribing

The link is created and managed in **My account → Profile → Calendar**:

1. Click _Create my link_ the first time. Unitae creates a private URL.
2. Click _Copy_ to put the URL on your clipboard. For your privacy, the link is shown only when it is made: once you leave the page, it can't be read again.
3. Paste it into your calendar app:
   - **Apple Calendar** — File → New Calendar Subscription → paste the URL
   - **Google Calendar** — Other calendars → From URL → paste the URL
   - **Outlook** — Add calendar → Subscribe from web → paste the URL

Most calendar apps refresh subscribed feeds every few hours on their own — you don't need to do anything when assignments change.

## Privacy

The link contains a long random token. Anyone holding the URL can read your assignments and absences, so treat it like a personal password: don't post it publicly, don't share it, and use _Change link_ or _Delete link_ below if it leaks.

The feed is read-only — nobody can use it to change your data or impersonate you.

## Managing the link

From **My account → Profile → Calendar**, you can:

- **Create** — Create the link the first time you want to use the feed.
- **Copy** — Put the URL on your clipboard, right after creating or changing it. Later, only a change of link gives you one to copy. The block says when a calendar app last read the feed.
- **Change link** (in the _More actions_ menu) — Replace the URL with a fresh one, after a confirmation. Any calendar app subscribed to the old link stops receiving updates and needs to be re-subscribed with the new URL. Use this if the link has been accidentally shared.
- **Delete link** (in the _More actions_ menu) — Delete the link entirely, after a confirmation. Subscribed calendar apps stop receiving updates. You can create a new link later if you change your mind.

Regeneration and revocation are recorded in the audit log, so administrators can trace token activity if there's ever a concern.

## Permissions

Any member with an active account can use this feature for themselves — no special permission is required. The link is always personal: you can never see another member's feed.

## Related

- [Events](events.md) — How programme assignments and absences feed into the calendar
- [Security](security.md) — How tokens and personal data are protected
