# Notification System

## Overview

Unitae has an event-driven notification system with debouncing, cancellation, and role-based recipient resolution. Notifications are triggered by business logic, buffered in PostgreSQL, and delivered via the BullMQ email queue: behind the in-app bell always, and as an email unless the recipient turned that email off (see [The bell](#the-bell)).

**Feature-owned definitions.** Each notification type is declared by the _feature that owns the domain event_ — territories owns `territory.sync.completed`, display-board owns `board.document.*`, and so on. The notifications feature is a pipeline: it aggregates definitions into a central registry, handles debounce/cancellation/preferences, and delivers emails. It does not know about any specific notification's payload or template.

## Architecture

**Registry assembly (module load time)**:

```
~/features/territories/server/notifications.server.tsx
    (defineNotificationType({...}))                    ─┐
                                                        │
~/features/display-board/server/notifications.server.tsx│
    (defineNotificationType({...}))                    ─┤
                                                        │
~/features/events/server/notifications.server.tsx      │
    (defineNotificationType({...}))                    ─┴──▶  NOTIFICATION_REGISTRY
                                                                (registry.server.ts)
                                                                       │
        ┌──────────────────────────────────────────────────────────────┼────────────────────────────┐
        ▼                                          ▼                    ▼                            ▼
NOTIFICATION_TYPES                    renderNotificationEmail    derivePreferenceCategories    Load-time guards:
(routing config, derived)             (lookup + delegate)        (preferences UI shape)        dupe check, cancels ref
```

**Runtime dispatch** — `notify()` enqueues; the BullMQ worker renders and delivers.
Instant and debounced paths converge at the worker.

An instant notice is pushed to the queue only once its transaction commits (`afterCommit`,
`app/shared/infra/after-commit.server.ts`). `withScope` holds the push and runs it after the commit, or drops it when the
transaction rolls back. A savepoint that rolls back (`inSavepoint`) drops the pushes held since it opened. So an action
that is refused after telling someone (the workbook apply's order, for example) e-mails nobody. A client no
`withScope` holds, such as a test's own transaction or a job's unscoped client, pushes at once. A debounced notice is a
row in the transaction, so it goes with the rollback anyway. Its writes (the debounced row, a cancellation) run in a savepoint
(`inSavepoint`): a failure there is logged and the notice dropped, and the caller's action goes on. Only a lost transaction
(`SavepointLostError`) is rethrown, since its commit would discard the action anyway.

```
notify(db, params)
       │
       ▼
NOTIFICATION_REGISTRY.get(type).routing
       │
       ├── Cancellation type ──▶ Cancel pending NotificationEvent rows
       │                         (or send fallback via the instant path)
       │
       ├── Debounced (>0 min) ─▶ Insert NotificationEvent (status: pending)
       │                              │
       │                   /cron/process-notifications
       │                              │
       │                              ▼
       │                   flushSettledNotifications()
       │                     (marks rows sent, enqueues digest job)
       │                              │
       └── Instant (0 min) ─────┐     │
                                ▼     ▼
                         emailQueue.add(...)
                     ('notification-instant' or
                      'notification-digest')
                                │
                                ▼   (BullMQ worker)
                       handleEmailWork(job)
                                │
                                ▼
                resolveRoleRecipients() / namedRecipient() (+ e-mail choice)
                                │
                                ▼
                        renderNotificationEmail()
                                │
                                ▼
                        sendEmail()

Failure handling (worker side, `handle-notification-email.server.ts`; the worker passes each digest run whether it is the job's final attempt, `handleEmailWork`):
- Renderer returns null (unregistered type / bad payload) → the notice is `failed` (digest) or dropped (instant), logged,
  and the job is not retried.
- A template callback that throws (a programmer bug) fails its job, so BullMQ retries it.
- Retried, up to `EMAIL_QUEUE_ATTEMPTS` (3) with exponential backoff from `EMAIL_QUEUE_BACKOFF_MS`
  (`app/shared/constants/queue-delays.ts`):
  - Instant, single recipient: a lookup or mailer error rethrows. The retry writes the same bell row (its `source` is the
    delivery id) and pushes only if that row is new, so nothing is shown or pushed twice.
  - Digest, named or role-routed, a throw before any e-mail has left the run (a lookup, a first send refused): rethrows.
    On the final attempt the failing batch is marked `failed` instead.
  - Digest, a throw outside the batches (the congregation lookup, the expiry cancel) before any send: rethrows. On the
    final attempt the notices still `sent` in the job are marked `failed` (best effort, logged), then the error is rethrown.
- Digest, a throw once an e-mail has left the run: the failing batch is marked `failed` and the job completes, without a
  retry. The closing `updateMany` that marks them is logged, never thrown.
- Instant, role-routed fan-out: each recipient is caught and logged, so one failing recipient does not stop the others,
  and the job completes.
- No second copy: each email carries a key made of its `source`, its recipient, and the congregation's id and address
  (`emailKey`, `deliver-notice.server.ts`). Resend sends one message per key for 24 hours, so a job run again within
  that time, after a lost answer or after the worker stopped halfway, mails nobody twice. The exception is a digest
  without event ids: its source is random, so each run has a new key. When a repeat's content has changed, Resend
  refuses it: the notice counts as delivered, and an error is logged with its recipient and `source`.
- A job that exhausts its attempts by throwing is kept as failed by BullMQ (`removeOnFail`, the last 20). Nothing else
  keeps it: the rows of a digest are marked `failed` by the paths above, not by BullMQ.
```

## Files

### Pipeline (notifications feature — infrastructure)

| File                                                                     | Purpose                                                                     |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `app/features/notifications/model/notification-definition.ts`            | `NotificationTypeDefinition<T>` interface + `defineNotificationType` helper |
| `app/features/notifications/server/registry.server.ts`                   | Central registry — one-line-per-feature aggregation                         |
| `app/features/notifications/server/notification-types.server.ts`         | Derived routing config map; reads when a waiting notice expires             |
| `app/features/notifications/server/notify.server.ts`                     | `notify()` entry point                                                      |
| `app/features/notifications/server/flush-settled.server.ts`              | Cron batch processor for debounced events                                   |
| `app/features/notifications/server/resolve-recipients.server.ts`         | Recipient lookup, each with whether they turned the email off               |
| `app/features/notifications/server/inbox.server.ts`                      | The bell's rows: written at delivery, marked read, deleted after 90 days    |
| `app/features/notifications/server/inbox.queries.ts`                     | The bell's list and its unread count                                        |
| `app/features/notifications/server/preferences.server.ts`                | User opt-in/opt-out management                                              |
| `app/features/notifications/server/preference-categories.server.ts`      | Derives preferences UI shape from the registry                              |
| `app/features/notifications/server/render-notification-email.server.tsx` | Registry lookup + delegates to `def.renderEmail`                            |
| `app/features/notifications/server/handle-notification-email.server.ts`  | Digest/instant worker plumbing                                              |
| `app/features/notifications/server/cleanup.server.ts`                    | Cleanup of old notification events                                          |
| `app/features/notifications/server/deliver-notice.server.ts`            | One notice to one recipient: bell, then push, then e-mail (`Delivery`)      |
| `app/features/notifications/server/digest-batches.server.ts`            | Groups a digest's events into the e-mails told together (`batchesOf`)       |
| `app/features/notifications/server/push-notice.server.ts`               | Pushes a new bell notice to the recipient's devices; "Hide details"         |
| `app/features/notifications/server/push-devices.server.ts`              | A browser's push subscription: register, forget, send limits                |
| `app/features/notifications/server/push-devices.queries.ts`             | The devices of an account, for the notifications page                       |
| `app/features/notifications/server/push-keys.server.ts`                 | The instance's VAPID key pair (made once, or from the environment)          |
| `app/features/notifications/server/preference-reach.server.ts`          | The preference types a reader can receive (`reachableNotificationTypes`)    |
| `app/features/notifications/jobs/handle-email-work.server.tsx`          | The e-mail queue's worker: digest or instant; passes a digest whether it is the final attempt |
| `app/shared/infra/after-commit.server.ts`                               | Holds an instant notice's queue push until its transaction commits          |
| `app/shared/infra/savepoint.server.ts`                                  | `inSavepoint`: a best-effort write whose failure does not abort the caller  |
| `app/features/notifications/routes/preferences.tsx`                      | Preference toggle UI                                                        |
| `app/features/notifications/routes/inbox.tsx`                            | The bell's list, and marking its notices read                               |
| `app/features/notifications/ui/Inbox*.tsx`                               | The bell, its panel, and their shared state                                 |

### Definitions (consumer features — one file each)

| File                                                         | Types owned                                         |
| ------------------------------------------------------------ | --------------------------------------------------- |
| `app/features/display-board/server/notifications.server.tsx` | `board.document.{created,updated,deleted,expiring}` |
| `app/features/events/server/notifications.server.tsx`        | the manifest of the events' types; `programme.assignment.*` in `programme-assignment-notifications.server.tsx` (assigned, unassigned), `programme-moved-notification.server.tsx`, `programme-cancelled-notification.server.tsx`, with the constants in `programme-assignment-type.ts` and the payload helpers in `programme-notice-payload.ts` |
| `app/features/events/server/reminder-notifications.server.tsx` | `programme.assignment.reminder`, `programme.group-duty.reminder` |
| `app/features/territories/server/notifications.server.tsx`   | `territory.sync.{completed,failed}`                 |
| `app/features/territories/server/territory-reminder-notifications.server.tsx` | `territory.attribution.reminder` |
| `app/features/territories/server/campaign-return-notifications.server.tsx` | `territory.campaign.returned` |

Templates live alongside definitions under `app/features/<feature>/emails/`.

## Triggering Notifications

Call `notify()` from service functions after a business operation:

```typescript
import { notify } from '~/features/notifications/index.server'

await notify(db, {
  type: 'board.document.created',
  entityType: 'BoardDocument',
  entityId: document.id,
  congregationId,
  actorId: currentUser.id,
  payload: { title: document.title, documentId: document.id },
})
```

| Field            | Description                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `type`           | Must exist in `NOTIFICATION_REGISTRY`                                                       |
| `entityType`     | Prisma model name (for grouping / debounceKey)                                              |
| `entityId`       | Resource ID                                                                                 |
| `congregationId` | Tenant ID                                                                                   |
| `actorId`        | User who triggered the event (optional)                                                     |
| `payload`        | Event-specific data, serialized to JSON (optional) — must match the definition's Zod schema |

The function is fire-and-forget — failures are logged but never block the calling operation. It resolves to whether the notice was written or queued: `false` when it was dropped (its write failed) or its type is unknown. The reminder sweeps count a `false` as failed.

## Event part dispatch gate

`programme.assignment.{assigned,unassigned}` (event-part notifications — the type strings kept the legacy `programme.assignment.*` name so pending `NotificationEvent` rows survive the model rename) are **whitelist-gated on the item's own schedule being `published`** in `notify-assignment.server.ts` (`dispatchAssignmentDiffs`, which reads it from the item, never from the caller). Each schedule of an event is published on its own, so an assignment in the draft program of a meeting whose duties are published stays silent. Assignments on a draft schedule never call `notify()` — no `NotificationEvent` row is created, no debounce is armed, nothing shows up in the queue.

When a schedule is published (`publishSchedule`, or `publishEvent` for the whole event), `fireReleaseNotifications` (`app/features/events/server/event-status.server.ts`) iterates every current item assignee and calls `notifyAssignment` for each — the _same_ code path that runs during a live edit, so the debounce, cancellation, and preference filter all apply uniformly. Withdrawing a schedule (`unpublishSchedule`, or `unpublishEvent` for the whole event) marks every `pending` `NotificationEvent` row targeting its assignments as `cancelled`, and takes its items out of the evening's reminders waiting for them (`cancelPendingAssignmentNotices`, `pending-notices.server.ts`): a reminder left with no line is cancelled, one left with other assignments is rewritten with those. An item outside any schedule, or one that no longer exists, is silent too, and logged as a warning: every writer puts an item in a schedule.

The gate is a **whitelist, not a blacklist**: the code checks `status === published`, not `status !== draft`. If we ever introduce a third status (e.g. `archived`), the safe default is "don't notify". Un-release wins over release only by not running — assignments made on a draft are silent by construction, so the release-time re-fire is the single source of "you were assigned" emails.

The debounce window is intentionally short at **30 minutes** (`ASSIGNMENT_DELAY_MINUTES`, `app/features/events/server/programme-assignment-type.ts`): it is a safety net for accidental releases, not a batching mechanism. Drafting removed the need for the older 2h window.

What a repetition publishes is told by the same notices (`publication-notices.server.ts`). The recurring-events job publishes the schedules its repetition fills, and `tellPublishedByJob` writes, in the same transaction and with no actor, the notice `fireReleaseNotifications` writes for each assignment. A change of a repetition calls `tellChangedHands`, which compares the published assignments before and after: `assigned` to who was given one, `unassigned` to who lost one, and what waits is cancelled for a schedule gone back to a draft. One `NotificationEvent` per assignment, as by hand, so every cancellation rule applies unchanged. They are grouped only when sent: the notices of one night, or of one change, share a `batch` in their payload and leave at the same moment (`leavesAt`), and a definition's `batch` (`model/notification-definition.ts`) renders those of one recipient, type and key in one e-mail (`digest-batches.server.ts`). Alone under its key, a notice is sent as any other; so are those of a person's own change to one event, which have no batch. A batch's `unassigned` waits like the rest: giving the assignment back before it leaves cancels it, and nobody is told.

A repetition changed from a date sends `programme.assignment.moved` (`repetition-notices.server.ts`): one notice per person, whose payload lists their moved assignments in published schedules, from the old date to the new. Its debounce key is the repetition's, so a change made again within the half hour replaces it, keeping the dates its reader knows; one put back as it was cancels it. Someone just given an assignment at its new date is told of it, not of the move.

A repetition stopped, or an event type deleted, sends `programme.assignment.cancelled` (`cancelled-notices.server.ts`): one notice per person, with the dates of their assignments in published schedules that go. Another stop within the half hour adds to it. A `moved` notice still waiting for an assignment that goes no longer says it, and the cancellation names the date its reader knows. Nobody is told of an assignment they had not been told of yet. Nothing is sent when an end is moved or removed.

A duty held by a publisher group sends the same notices to the group's overseer and its assistant, with the group's name in the payload (`group`), which each e-mail says. `computeNotifyTargets` resolves them when a schedule is published, deleted, moved or cancelled, `dutyHolderDiffs` when a published duty changes hands. A duty held by free text tells nobody, and a group's members are not written to: they see it on their home page and in their calendar feed (`DUTY_HELD_FOR`). An overseer who changes afterwards is not told of what the group already had. A group's `assigned` notice still waiting goes when the duty leaves the group, or the group is deleted (`cancelPendingGroupNotices`), whoever leads it by then, and nobody is told of that cancellation.

## Reminders

A reminder is a notice no action writes: the reminders job (`handle-reminders-work.server.ts`, hourly, the `reminders`
queue) writes it when its time comes, and it then goes through the pipeline as any other: the bell, push and email,
each person's choices applying. Reminders are on by default. Each kind has its own hour and window: the evening, from
18:00, for assignments; the day, from 09:00, for territories; both until midnight in the congregation's zone.

- **Tomorrow's assignments** (`programme.assignment.reminder`, `remindTomorrowsAssignments`). From 18:00 in the
  congregation's zone (`reminderEvening`), each person with an assignment of tomorrow's events in a published schedule
  gets one notice listing them. A duty a group holds is reminded separately, to its overseer and assistant (below). Left
  out: an assignment its person was told of since the day began (an `assigned` notice sent or still waiting, whatever
  the person's channels for that type): they just heard. Its words are the reader's own assignments, each with its time
  (the title says the day from the day it is read: "Tomorrow" the evening it is sent, "Today" the next morning,
  "Yesterday" or "3 days ago" after, a date once more than a week has passed), written out when read in the reader's language and the congregation's zone. Its
  payload is checked when written, so one the bell could not read fails the job at once.
- **Tomorrow's duties of a group** (`programme.group-duty.reminder`, the same run). Its overseer and its assistant get
  one notice listing the duties their group holds tomorrow, each line naming the group, under the same rules. It goes
  to whoever leads the group that evening, so an overseer who took over after the duty was published is reminded too.
  Its own preference, shown only to whoever leads a group (`audience: { groupLeader: true }`: the session's account
  is a group's `responsibleId` or `deputyId`). One's own assignments and one's group's never share a notice.
- **Once an evening** (assignments and group duties). The notice is written as a waiting `NotificationEvent` (`leavesAt` now), keyed on its day
  (`AssignmentReminder` or `GroupDutyReminder` / `20261217`): each hourly run until midnight reads who was reminded
  already of that kind and reminds only the others, so a worker down at 18:00 still reminds that evening and a run
  that comes again sends nothing twice. Two runs at once (an old worker and a new one) wait for each other on a lock
  per congregation. A reminder whose delivery failed is not written again (the bell and the push may have gone). It
  leaves with the next pass of
  `/cron/process-notifications`, a few minutes later. A failed run is retried the next hour, except the evening's last.
  Each line names its item (`itemId`), which is how a withdrawal finds it. A reminder written before `itemId` existed is
  not found by a withdrawal and is sent as written.
  A reminder cancelled by a withdrawal still counts as that evening's, so a schedule published again the same evening
  sends no reminder to those whose reminder was cancelled. They get the assignment notice of the new publication
  instead (an item told the same day is never in the reminder anyway, `toldSince`), unless they turned that
  notification off: then they get nothing that evening. Accepted, publishing again within the evening being rare.
  The type's delay must stay above 0: only a delayed type is written as a waiting row. One still waiting when its day
  begins (the cron or the worker fell behind) is dropped as `cancelled`: it would come too late (`expiresAt`, below).
- **A territory due back** (`territory.attribution.reminder`, `remindTerritoriesDue`, a sweep of its own in the same
  job). From 09:00 in the congregation's zone (`reminderMorning`), each holder of a territory due back within a week
  (from tomorrow to a week from today; the day of its `lateDate` as entered, see below) gets one
  notice per due day listing them, keyed on that day (`TerritoryReminder` / `20261224`). Most are reminded the morning a
  week before; one whose due day moved closer since (extended, resumed after a pause), or that a worker down that day
  missed, the next morning. A territory is reminded of once per due day: the territories of earlier reminders are read
  from their payloads, and a holder gets a new notice, listing them all, only when one joined that day since. Left out:
  a paused territory, a returned one, one a campaign returns on its own (`endCloseCampaign`) before its due day, one
  given less than a week before its due day (its start is the day entered, at the server's midnight, `parseLocalDate`,
  and read back with `formatLocalDate`). Its title says the due day from the day it is read. A failed run is retried the
  next hour, except the day's last. Its own category, **My territories**, for any account linked to a publisher record
  (`audience: { member: true }`).
  A loan's `startDate` and `lateDate` are the days entered, written at the server's midnight (`parseLocalDate`; lifting
  a pause moves `lateDate` by the hours it lasted). They are read back as such, with `formatLocalDate`, never as an
  instant in the congregation's zone, where a day written so falls on the day before west of the server. What reaches
  the holder (My territories, the home page, the publisher record) carries them as the start of those days in the
  congregation's zone (`dayStartIn`), so `loanStatus`, the labels and the relative dates read the day entered.

A campaign that returns its territories on its own (`endCloseCampaign`) tells their holders when it ends, by its date
or by hand (`endCampaign` → `tellCampaignReturns`): `territory.campaign.returned`, one notice per holder listing their
territories, written as a waiting notice in the ending's transaction (`Campaign` / its id), under **My territories**.
A notice that cannot be written is logged, counted in the lifecycle job's line (`noticesFailed`) and never stops the
campaign from ending. A territory removed from a running campaign's scope is closed without a notice
(`applyScopeChange`).

The worker gives the job its sweeps (`ASSIGNMENT_SWEEP` from events, the territories' from territories), each run for
each congregation in a transaction of its own: one that fails never undoes another's reminders.

## The bell

Every notice that leaves the pipeline is also written behind its recipient's bell: one `InboxNotification` row per
recipient for each notice, or batch told in one email (`keepForInbox`, `inbox.server.ts`). It is written whatever the
recipient's preference: a preference turns the **email** off, never the bell. A cancelled notice never leaves, so it
never appears.

- **Checked first.** A notice the bell cannot word (its type unregistered, a payload its definition no longer reads) is
  drift: no row, no email, and the delivery reports a permanent failure.
- **Once per delivery.** The row's `source` is unique per account: a delivery run again writes it once.
  - A digest's is its event ids (`event:12,13`). A digest run again (a retry, or a job the worker left halfway)
    writes no second row. A digest without event ids (queued before they were carried) gets a random source.
  - An instant notice's is the `deliveryId` `notify()` gives its job (`job:<uuid>`), the same on each BullMQ retry and
    unique across Redis resets; a job queued before it carries its queue id instead. A single-recipient instant
    job retries after a failed email; so does a digest that has mailed nothing yet.
- **A failed write.** When an email goes too, it is logged and the email still goes. When the bell is the only channel
  (email turned off, a demo copy), it fails the delivery: the instant job retries, and a digest is retried or marks its
  event `failed` as in the failure handling above.
- **Demo copies** keep their notices behind the bell and mail nobody. **Suspended** congregations get neither.
- **Words.** A row stores the type and the payloads; its words are rendered when read, in the reader's language, by the
  definition's `inbox` (`title`, `text`, `link`), or `batch.inbox` for several (`renderInboxLine`, which also gives the
  definition's category for the icon). A row its definition can no longer word, or whose definition throws, is left out
  of the list; a link that is not a path of the app leads home. The text holds no recipient's address and no person
  the payload does not name: push notifications will reuse it on a lock screen.
- **Reading.** `inboxOf` lists the reader's own rows of the last 90 days, at most the 100 newest, grouped today / this
  week / earlier in the congregation's time zone. `unreadInboxCount`, the bell's number, counts the unread of the same
  90 days (past the 100 shown, "Mark all as read" clears them); the authenticated layout counts it, so it changes after
  a form is sent, not while a page stays open. `/me/notifications/inbox` serves the list and marks one notice or all
  read, answering a failure itself (`items: null`, `ok: false`) so the panel says it rather than the error screen. The
  panel (`InboxPanel`) loads it only while open, and closes the help's panel (and is closed by it) so one panel stands
  beside the page.
- **Retention.** `cleanupNotificationEvents` also deletes the rows older than 90 days (`deleteOldInbox`).

## Push

A notice the bell gets **new** (its row created, not found already) is pushed to the recipient's devices with the bell's
words (`pushNotice`, `push-notice.server.ts`), from `deliverNotice` (`deliver-notice.server.ts`), before its email.

- **Choices.** Each type has a push choice beside its email one (`NotificationPreference.push`, on by default; a
  category's `*` row counts for every type of it). `resolveRoleRecipients` / `namedRecipient` give `pushOff` beside
  `mailOff`. Demo copies push nothing; suspended congregations get nothing.
- **Devices.** A `PushDevice` is a browser's Web Push subscription. Its endpoint names the browser, not the account:
  subscribing again from it, as another account of the congregation, moves it (`registerPushDevice`); each congregation being its own site, the same browser is a device of each apart. A device subscribed with other keys than the instance's is refused. Only the push services' hosts are
  accepted (`isPushEndpoint`), at subscription and at send: the server never posts to an address a visitor chose. Ten
  per account at most. The page matches its own browser by the endpoint's SHA-256 (`endpointHash`); the endpoint never
  leaves the server.
- **Keys.** `pushKeys` makes the instance's VAPID pair once (two processes asking at once make it once) and keeps it in
  `PushKey`, the private key encrypted as the two-step seeds are; `UNITAE_PUSH_PUBLIC_KEY` / `UNITAE_PUSH_PRIVATE_KEY`
  override it. Read outside the request's transaction. A device subscribed with another key is forgotten at the next
  send; its browser subscribes afresh on its next visit to the notifications page (`PushDevices` replaces a subscription
  made with other keys). A stored key that no longer decrypts (the session secret it was encrypted with dropped) turns
  push off, said once in the logs; deleting the `PushKey` row makes new keys.
- **Sending.** All the recipient's devices at once, one day of `TTL`, ten seconds of silence per device and fifteen for
  them all. A device its push service no longer knows or refuses (401, 403, 404, 410) is forgotten, the reason logged;
  any other failure is logged with its status and the device kept. A push never fails the delivery: the bell has the
  notice.
- **Hide details.** An account may hide what its pushes say (`UserAccount.pushHidesDetails`, "On the lock screen"):
  `pushNotice` then sends only "Unitae" and "New notification" (`HIDDEN_PUSH_TITLE`), not even the congregation's
  name, which alone could say who its reader is, with the same link and inbox id, so a tap still opens the notice. The
  bell and the email keep the detail. An account not found hides; a read that fails sends nothing. Some browsers still
  show the site's address beside a notification. The section is not shown where the instance pushes nothing.
- **iPhone and iPad.** An iPhone or iPad (any browser there) pushes only to a site added to the home screen and opened
  from there, from iOS 16.4 (`needsHomeScreen`, which leaves older ones unsupported). The notifications page shows a
  home-screen panel (its "See how" opens the steps) instead of "Turn on", and the bell's offer leads there while the
  account has no device on Apple's push service. The home-screen app keeps its own cookies: its reader signs in again
  there.
- **Leaving.** Signing out (the menu, or the sign-out link of the pages outside the app) tells the server this browser
  leaves and ends its subscription (`forgetBrowserPush`), so the next person on it gets nothing. A password an administrator
  invalidates removes all the account's devices.
- **The browser.** `public/sw.js` shows each push (always, even unreadable: a browser may stop delivering to a site
  whose pushes show nothing) and, on a tap, marks it read and opens its page, a path of the site only. It caches nothing
  and handles no request. `ui/push-client.ts` asks the permission straight from the click (Safari forgets the gesture
  across a wait), subscribes, and saves the device; `PushDevices` (the notifications page) and `PushOffer` (the top of
  the bell's panel, until answered or put off on that device; never in a demo copy) use it.

## Board end-date notices

`checkExpiringDocuments` (`app/features/display-board/server/expiration-notifications.server.tsx`) runs from the daily
`/cron/board-expirations` route. It looks 48 hours ahead and announces each document to the validators with
`board.document.expiring`, an instant notice with no waiting row. A document already in a validator's bell as expiring
(read from `InboxNotification`, the last three days) is skipped, so it is announced once, by the first run that finds it.

## Debounce & Flush

When `debounceMinutes > 0`, `notify()` creates a `NotificationEvent` row in PostgreSQL with `status: 'pending'` and `debounceUntil` set to `now + debounceMinutes`.

The flush is the cron route `app/shell/cron.process-notifications.tsx` (`/cron/process-notifications`), which calls
`flushSettledNotifications()`, which:

1. Fetches the pending events where `debounceUntil <= now` (with `FOR UPDATE SKIP LOCKED`), in pages of 500, 20 at most
2. Marks `cancelled` those past their definition's `expiresAt` (no longer worth sending), with a warning in the log
3. Groups the others by congregation, recipient, and type category
4. Marks them `status: 'sent'`, and commits
5. Pushes `notification-digest` jobs to the email queue

A digest the queue refuses puts its events back to `pending` for the next pass, and the endpoint answers 500 so that the scheduled job shows the failure.

This endpoint should be called every 5–10 minutes. See [Cron Jobs](../self-hosting/cron-jobs.md).

## Cancellation

Cancellation types (e.g., `board.document.deleted`) attempt to cancel pending debounced events for the same entity. If matching pending events are found, they are marked as cancelled. If none are found, the `fallback` config is used to send a notification instead. The cancelling writes run in a savepoint, like the debounced ones (see Overview).

## Recipient Resolution

`resolveRoleRecipients()` finds the `UserAccount`s a role's notice reaches (`namedRecipient()` the one an `entity-user` notice names):

1. Queries active accounts in the congregation that hold the configured permission via either source (account-scoped `UserRoleAssignment` → role permissions, or identity-scoped `MemberRoleAssignment` on the linked Member → role permissions). Uses `findNotificationRecipientsWithPermission` (`app/shared/auth/permissions.server.ts`), which builds the two-branch OR filter and leaves out the inactive, left and anonymised accounts (`notificationRecipientFilter`).
2. Loads `NotificationPreference` records for those accounts.
3. Flags (`mailOff`) the accounts that turned this notification's email off (exact match or wildcard `category.*`): they still get it behind the bell.
4. Resolves the display firstname per account (prefers linked Member's firstname over UserAccount's) via `displayFirstname`.
5. Returns every recipient, each with its flag.

Members without an account are not addressable as notification recipients (no email, no preferences); the resolver naturally skips them.

## User Preferences

Users manage their preferences at `/me/notifications` (“My account › Notifications”). Preferences are stored in the `NotificationPreference` model with a compound key of `userId + notificationType + congregationId`.

The preferences UI shape is derived from `NOTIFICATION_REGISTRY` at loader time — `derivePreferenceCategories()` groups definitions by `category.key` and resolves the Paraglide label accessors. Adding a new type appears automatically.

The page lists only the types that can reach the reader (`reachableNotificationTypes`):

- a **role fan-out** type is shown when the account matches the delivery's own filter for its `recipientRole` (`receivesRoleNotifications`, the per-account twin of `findNotificationRecipientsWithPermission` — a permission held only through admin's can-do-anything does not count, exactly as in delivery);
- any other type declares its `audience`: `{ member: true }` when it is addressed to the account of a record (program assignments), `{ groupLeader: true }` when it goes to a group's overseer and assistant, `{ permission }` when it goes to whoever took an action that needs that permission (a building sync needs `CanManageBuildings`);
- a type with neither is shown to everyone.

`category.hint` says why a category reaches the reader when not everyone gets it; `description` is a line under a toggle (when it is sent).

Wildcard preferences (e.g., `board.*`) turn off all the emails of a category; the bell still gets them.

## Adding a New Notification Type

Your feature owns the notification. All work lives in your feature except a single import line.

### 1. Create the React Email template

`app/features/<feature>/emails/<name>.tsx` — a React Email component with default props for the dev preview.

### 2. Add i18n keys

Add subject, body, category-label, and toggle-label keys to `app/i18n/messages/en.json` and `app/i18n/messages/fr.json`. Paraglide's typed accessors catch missing keys at compile time.

### 3. Author the definition

`app/features/<feature>/server/notifications.server.tsx`:

```tsx
import { defineNotificationType, type NotificationTypeDefinition } from '~/features/notifications'
import * as m from '~/i18n/paraglide/messages'
import { z } from 'zod'
import MyTemplate from '../emails/my-template'

const myTypeDef = defineNotificationType({
  type: 'myfeature.myentity.myaction',
  category: { key: 'myfeature', label: () => m.notification_category_myfeature() },
  label: () => m.notification_myfeature_myaction(),
  // For an `entity-user` type, say who can ever receive it: { member: true } or { permission: Permission.X }.
  // audience: { permission: Permission.CanDoSomething },
  routing: {
    // See NotificationTypeConfig for the shape; other strategies include
    // 'entity-user' (recipientId passed by the caller of notify()) and the
    // cancellation-type shape used by board.document.deleted.
    debounceMinutes: 0,
    recipientStrategy: 'role',
    recipientRole: 'my-permission-key',
  },
  payload: z.object({
    someId: z.number().int().positive(),
    someName: z.string(),
  }),
  subject: payload => m.email_my_subject({ name: payload.someName }),
  renderEmail: ({ payload, recipient, congregation }) => (
    <MyTemplate
      email={recipient.email}
      firstname={recipient.firstname ?? undefined}
      name={payload.someName}
      deepLinkUrl={`${congregation.baseUrl}/myfeature/${payload.someId}`}
      platformName={congregation.displayName}
    />
  ),
  // What the bell shows: worded when read, linking to a page of the app.
  inbox: payload => ({ title: m.notification_my_title(), text: payload.someName, link: `/myfeature/${payload.someId}` }),
  example: { someId: 1, someName: 'Sample' },
})

export const myfeatureNotifications: NotificationTypeDefinition<unknown>[] = [
  myTypeDef,
] as NotificationTypeDefinition<unknown>[]
```

The generic `T` flows from the Zod schema into `subject`, `renderEmail`, and `example`. Rename a payload field and TypeScript reports the mismatch at every use site.

Its `inbox` (and `batch.inbox` if it has a `batch`) is what the bell shows, in three strings. The contract test renders
both from `example`.

A notice that speaks of a day ("tomorrow", "due back in a week") declares `expiresAt`: the moment it is no longer worth
sending. One that is still waiting then (the cron stopped, the queue or the worker fell behind) is dropped as
`cancelled`, both when the flush reads it and when its e-mail job runs: no e-mail, no push, nothing behind the bell, and
a warning in the log naming the notices. The reminders expire when the day they speak of begins (assignments, group
duties) or when the due day begins (territories), in the congregation's zone. Only a delayed type's `expiresAt` is
read: an instant notice has no waiting row. An `expiresAt` that throws keeps the notice, logged as an error.

### 4. Colocate a test

`app/features/<feature>/server/notifications.server.test.ts` — assert every definition's example parses and renders. See existing tests in `territories/` or `display-board/` for the shape. Required by `check-service-test-coverage`.

### 5. Re-export via your server barrel

`app/features/<feature>/index.server.ts`:

```typescript
export { myfeatureNotifications } from './server/notifications.server'
```

### 6. Register in the central aggregation

`app/features/notifications/server/registry.server.ts` — one import + one entry in `manifests`:

```typescript
import { myfeatureNotifications } from '~/features/<feature>/index.server'

const manifests = {
  boardNotifications,
  eventsNotifications,
  territoryNotifications,
  myfeatureNotifications, // ← added
}
```

### 7. Call `notify()` from your service function

```typescript
await notify(db, {
  type: 'myfeature.myentity.myaction',
  entityType: 'MyEntity',
  entityId: entity.id,
  congregationId,
  actorId: currentUser.id,
  payload: { someId: entity.id, someName: entity.name },
})
```

Done. The preferences UI toggle, the routing config, the render dispatch, and the contract test all pick up the new type from the registry — no other central files need editing.

## Anti-patterns

- **Do not** put email templates in `notifications/emails/`. Templates live with the domain that owns the event.
- **Do not** hand-maintain entries in `NOTIFICATION_TYPES` (`notification-types.server.ts`): it is derived from the registry. The preferences UI shape is derived server-side by `derivePreferenceCategories()`; `notification-preference.type.ts` holds only the view interfaces used to type the loader's return.
- **Do not** use side-effect registration (`import for effect; register()`). Module load order is unreliable; the explicit registry import list stays auditable and testable.
- **Do not** call `notify()` from a route action. Wrap it in a service function, same rule as `audit()`.

## Related

- [Background Processing](background-processing.md) — Email queue architecture
- [Email Templates](email-templates.md) — How to create email templates (React Email + Resend)
- [Cron Jobs](../self-hosting/cron-jobs.md) — `/cron/process-notifications` schedule
