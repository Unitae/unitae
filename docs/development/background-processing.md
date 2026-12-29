# Background Processing

## Overview

Unitae uses a Redis-based background job processing system built on **BullMQ**. A single multi-queue worker process handles eight job types: territory data sync, email notifications, PDF thumbnail generation, data transfer (export/import), archive checks of uploaded imports, data retention (daily auto-anonymisation), the campaign lifecycle (daily date-driven activation/end of publishing campaigns), and recurring events (daily creation of meetings two months ahead). Jobs carry `congregationId` to maintain tenant isolation.

## Architecture

```
Web Pod                                    Worker Pod (workers/worker.server.ts)
┌──────────────────────────────┐           ┌─────────────────────────────────────────┐
│  Route / Cron Action         │           │  syncWorker           (concurrency 1)   │
│                              │           │    → handleSyncWork()                   │
│  syncQueue.add(...)          │── Redis ─▶│                                         │
│  emailQueue.add(...)         │── Redis ─▶│  emailWorker          (concurrency 5)   │
│  thumbnailQueue.add(...)     │── Redis ─▶│    → handleEmailWork()                  │
│  dataTransferQueue.add(...)  │── Redis ─▶│                                         │
│  dataCheckQueue.add(...)     │── Redis ─▶│                                         │
│                              │           │  thumbnailWorker      (concurrency 2)   │
└──────────────────────────────┘           │    → handleThumbnailWork()              │
                                           │                                         │
                                           │  dataTransferWorker   (concurrency 1)   │
                                           │    → handleDataTransferWork()           │
                                           │                                         │
                                           │  dataCheckWorker      (concurrency 2)   │
                                           │    → handleDataCheckWork()              │
                                           │                                         │
                                           │  retentionWorker      (concurrency 1)   │
                                           │    → handleRetentionWork()              │
                                           │    ▲ daily cron @ 03:00 UTC             │
                                           │      (upsertJobScheduler)               │
                                           │                                         │
                                           │  campaignWorker       (concurrency 1)   │
                                           │    → handleCampaignLifecycleWork()      │
                                           │    ▲ daily cron @ 02:00 UTC             │
                                           │                                         │
                                           │  recurringEventsWorker (concurrency 1)  │
                                           │    → handleRecurringEventsWork()        │
                                           │    ▲ daily cron @ 01:00 UTC             │
                                           │                                         │
                                           │  remindersWorker      (concurrency 1)   │
                                           │    → handleRemindersWork()              │
                                           │    ▲ hourly cron @ :00 UTC              │
                                           │                                         │
                                           │  Health endpoint (port 9090)            │
                                           └─────────────────────────────────────────┘
```

## Queue Registry

Queue names are centralized in `app/shared/infra/queues.server.ts`:

```typescript
export const QUEUE_NAMES = {
  sync: 'syncQueue',
  email: 'emailQueue',
  thumbnail: 'thumbnailQueue',
  dataTransfer: 'dataTransferQueue',
  dataCheck: 'dataCheckQueue',
  retention: 'retentionQueue',
  campaign: 'campaignQueue',
  recurringEvents: 'recurringEventsQueue',
  reminders: 'remindersQueue',
} as const
```

## Queues

### Sync Queue

Runs the address sync (BANO) for the prospection pages. Each job carries out one `BuildingSync` run, recorded before the job is queued.

- **Producer**: the prospection sync route, after `startBuildingSync` commits the run (`app/features/territories/server/sync-queue.server.ts`)
- **Handler**: `app/features/territories/jobs/handle-sync-work.server.ts`
- **Concurrency**: 1. Syncs from different congregations wait for each other; a whole administrative area takes a few minutes.
- **Retries**: none. A failure closes the run as failed with a reason and notifies whoever started it; they run it again.
- **Transactions**: the file is read in full before anything is written, then saved in batches of 250 addresses, each in its own short `withScope` transaction. Never put the whole import in one transaction: Prisma's interactive transactions time out after 5 s by default.
- **Job data**: `{ runId, userId, congregationId }` (`runId` is absent on jobs queued before runs were recorded; the handler opens a run for them)

### Email Queue

Sends notification emails asynchronously with automatic retries.

- **Producer**: `app/shared/infra/email-queue.server.ts`
- **Handler**: `app/features/notifications/jobs/handle-email-work.server.tsx` (dispatches to `app/features/notifications/server/handle-notification-email.server.ts`)
- **Concurrency**: 5 (IO-bound Resend API calls)
- **Retries**: 3 attempts, exponential backoff (5s base)
- **Tenant isolation**: Uses `unscopedDb` with explicit `congregationId` filtering
- **Locale**: Wraps email rendering in `runInWorkerContext(congregation.locale, congregation.timezone, ...)` for i18n

Job types (discriminated union on `type`):
- `notification-digest`: Batched notification email after the debounce window settles
- `notification-instant`: Immediate notification email (no debounce)

### Thumbnail Queue

Generates PDF thumbnails asynchronously after document upload.

- **Producer**: `app/features/display-board/server/thumbnail-queue.server.ts`
- **Handler**: `app/features/display-board/jobs/handle-thumbnail-work.server.ts`
- **Concurrency**: 2 (CPU-bound `pdftoppm` subprocess)
- **Retries**: 3 attempts, exponential backoff (5s base)
- **Job data**: `{ congregationId, documentId, pdfStorageKey }`
- **Flow**: Fetch PDF from storage → run `pdftoppm` → upload thumbnail → update document record

Documents are created with `thumbnailUri: null` and updated asynchronously when the worker completes.

### Data Transfer Queue

Handles congregation data export and import as background jobs.

- **Producer**: `app/features/settings/server/data-transfer-queue.server.ts`
- **Handler**: `app/features/settings/jobs/handle-data-transfer-work.server.ts`
- **Concurrency**: 1 (IO-intensive archive creation/extraction)
- **Retries**: None (1 attempt only)
- **Tenant isolation**: Uses `withScope(congregationId, ...)` for RLS-scoped DB access

Job types (discriminated union on `type`):
- `export`: Creates a `.unitae` archive (ZIP) with congregation data and optional uploaded files
- `import`: Extracts a `.unitae` archive and imports entities with ID remapping

### Data Check Queue

Checks an uploaded archive before its import is confirmed: reads it under the archive limits and returns what it holds (entity counts, conflicts, warnings).

- **Producer**: `app/features/settings/server/data-check-queue.server.ts`
- **Handler**: `app/features/settings/jobs/handle-data-check-work.server.ts`
- **Concurrency**: 2, its own worker, so a check never waits behind another congregation's import or export
- **Retention**: completed and failed jobs are kept for one hour (`CHECK_RESULT_SECONDS`), on the queue itself, so no other queue's history is trimmed
- **Job data**: `{ congregationId, userId, storageKey, locale }`; the locale is the uploader's, and the warnings are written in it
- **Readers**: `getOwnedDataCheckJob` (same congregation and uploading account) and `readArchiveCheck` (the page's and the confirmation's view of the check)

### Retention Queue

Runs the daily data-retention sweep that auto-anonymises members who left the congregation longer ago than the retention window.

- **Producer**: `app/features/settings/server/retention-queue.server.ts`
- **Handler**: `app/features/settings/jobs/handle-retention-work.server.ts`
- **Concurrency**: 1
- **Retries**: None (1 attempt only)
- **Schedule**: A single repeating job registered at worker startup via `retentionQueue.upsertJobScheduler('retention-daily', { pattern: '0 <RETENTION_CRON_HOUR_UTC> * * *', tz: 'UTC' })` — runs daily at 03:00 UTC by default. `upsertJobScheduler` is idempotent, so restarts don't pile up duplicate schedules.
- **Behaviour**: Iterates every active congregation and calls `autoAnonymizeRetentionCandidates(db, congregationId, DEFAULT_RETENTION_MONTHS, ...)`, which anonymises members whose `leftAt` is older than the window. A group's overseer is anonymised like anyone else; the group keeps pointing to the scrubbed record until an admin chooses another. It then calls `eraseLeftAccounts`, in a transaction of its own: every account whose record is anonymised is erased (`scrubAccount`), whichever night anonymised the record, and accounts anonymised earlier lose whatever they still held. The congregation's last administrator is skipped with a warning until there is another.

This is distinct from the `/cron/retention` HTTP endpoint (expired-token / withdrawn-consent cleanup), which is triggered by an external scheduler — see [Cron Jobs](../self-hosting/cron-jobs.md).

### Campaign Lifecycle Queue

Runs the daily date-driven pass over publishing campaigns: activates campaigns whose start day has
arrived and ends campaigns whose inclusive end date is fully past, applying each campaign's
configured start/end transitions (pause/close regular attributions, auto-reassign, auto-close
campaign attributions, resume).

- **Producer**: `app/features/territories/server/campaign-queue.server.ts`
- **Handler**: `app/features/territories/jobs/handle-campaign-lifecycle-work.server.ts`
- **Concurrency**: 1
- **Retries**: None (1 attempt only — transitions are idempotent and the next tick converges)
- **Schedule**: A repeating job registered at worker startup via `campaignQueue.upsertJobScheduler('campaign-lifecycle-daily', { pattern: '0 <CAMPAIGN_CRON_HOUR_UTC> * * *', tz: 'UTC' })` — daily at 02:00 UTC by default, deliberately an hour before the retention sweep. The worker also enqueues one catch-up sweep at boot so a worker that was down over a start/end date converges immediately.
- **Behaviour**: Iterates every active congregation with per-tenant error isolation and runs `runCampaignLifecycleSweep`, which delegates to the campaign lifecycle workflow (`campaign-lifecycle.workflow.ts`) as a synthetic system actor. Saving a campaign create/edit form also runs the sweep inline for that congregation, so a campaign that is already due activates without waiting for the cron.

### Recurring Events Queue

Keeps every event type holding a repetition in force created two months ahead, as events with no author, each holding its
type's schedules. A schedule the job fills entirely from the repetition's in-form duties starts published; the others start as
drafts, which the people who prepare programmes fill in. A type's own weekday is never read: its repetitions hold it.

- **Producer**: `app/features/events/server/recurring-events-queue.server.ts`
- **Handler**: `app/features/events/jobs/handle-recurring-events-work.server.ts`
- **Concurrency**: 1
- **Retries**: None (1 attempt only — the pass is idempotent and the next tick converges)
- **Schedule**: `recurringEventsQueue.upsertJobScheduler('recurring-events-daily', { pattern: '0 <RECURRING_EVENTS_CRON_HOUR_UTC> * * *', tz: 'UTC' })` — daily at 01:00 UTC, before campaigns and retention, plus one catch-up sweep at boot.
- **Behaviour**: For each active, non-suspended congregation, in its own time zone and with per-tenant error isolation, `extendRecurringEvents` locks each template row, then, for each of its repetitions in force (`RecurrenceRule`, several per kind), creates the missing days on its weekday after its high-water mark (`RecurrenceRule.generatedUntil`, a local `YYYY-MM-DD` day), at its hours and under its name, and raises the mark (the kind's too, which an older worker reads). A repetition whose hours cannot be read is skipped and logged, alone. A day already held by one of the repetition's events — its occurrence, or the day it was moved to — is skipped; another repetition's event never holds it. One journal entry per kind records how many meetings it created. It only ever goes forward from that mark, so a day someone removed — an assembly week — is never refilled. Then `giveKindSchedules` gives every meeting of the job still waiting for them its kind's schedules, as the system (`asSystemContent`, so they stay untouched): those just made, and those made before whose kind now has something to give; never one given them before (`schedulesGivenAt`) or changed by a person. All the kinds it writes events of are locked at once, in id order. Each congregation runs in its own language (`runInWorkerContext`): an unnamed main room is written in it. Registration and first-account setup run the same function once, so a new congregation starts with its first two months.

### Reminders Queue

Writes the reminders no action writes, when their time comes (see `notifications.md`, Reminders).

- **Producer**: `app/features/events/server/reminders-queue.server.ts`
- **Handler**: `app/features/events/jobs/handle-reminders-work.server.ts`
- **Concurrency**: 1
- **Retries**: None (1 attempt only — each reminder is written once per person and day, so the next hour converges, unless the failed run was the last of its window, before midnight local)
- **Schedule**: `remindersQueue.upsertJobScheduler('reminders-hourly', { pattern: '0 * * * *', tz: 'UTC' })` — hourly, plus one catch-up sweep at boot.
- **Behaviour**: For each active, non-suspended congregation, in its own language and zone and with per-tenant error isolation, `remindTomorrowsAssignments` acts from 18:00 local until midnight: one notice to each person with an assignment tomorrow, and one to the overseer and the assistant of each group holding a duty tomorrow, each unless reminded already of that kind that evening; and from 09:00 local until midnight, `remindTerritoriesDue` reminds each holder of a territory due back within a week, once per territory and due day. Each sweep runs in a transaction of its own; the worker passes them to the handler. A zone not a whole number of hours from UTC reminds at its first whole UTC hour after 18:00 or 09:00 (18:30 and 09:30 in India, 18:45 and 09:45 in Nepal). A reminder that could not be written fails the job, like a congregation that failed.

## Worker Locale Support

Background emails must render in the right language: the congregation's, or for an email addressed to one account, that account's own choice when it made one. The worker uses `AsyncLocalStorage` via `app/shared/utils/worker-locale.server.ts`:

```typescript
import { runInWorkerContext } from '~/shared/utils/worker-locale.server'

// In email handler:
await runInWorkerContext(congregation.locale, congregation.timezone, async () => {
  // All Paraglide m.*() calls resolve to the correct locale
  await sendEmail({ subject: m.email_subject(), ... })
})
```

`runInWorkerContext` sets the locale through `runWithLocale` from `app/shared/utils/locale-scope.server.ts`, the one `getLocale()` override shared with the web server, and keeps the timezone for `getWorkerTimezone()`. Inside it, wrap a send addressed to one account in `runWithLocale(accountLocale(account, congregation.locale), ...)`, as the notification emails do per recipient. See [Internationalization](internationalization.md#which-language-applies).

## Worker Health & Lifecycle

The unified worker (`workers/worker.server.ts`) manages all eight queue workers:

- **Health port**: HTTP server on `UNITAE_WORKER_HEALTH_PORT` (default 9090)
- **Liveness**: `GET /livez` returns 200 until the worker starts shutting down
- **Readiness**: any other path returns 200 only when ALL workers have fired `ready`, every daily scheduler is registered, and none are closing
- **Graceful shutdown**: On SIGINT/SIGTERM, closes the health server then calls `worker.close()` on all workers via `Promise.allSettled`

## Development

```bash
# Start Redis
docker compose -f docker/docker-compose.dev.yml up -d

# Start worker (separate terminal)
pnpm start:worker

# Start web app
pnpm start:dev
```

The worker is only needed if you're working on a background job: territory sync, document uploads and thumbnails, board notifications, congregation export/import or its checks, the retention sweep, the campaign lifecycle, or recurring events. Most development can be done without it.

## Deployment

- Worker runs as a separate process from the web server
- Same Docker image, different command: `pnpm start:worker`
- The health endpoint (see Worker Health & Lifecycle) can back the orchestrator's liveness and readiness probes
- Scales independently from web processes

## Adding New Job Types

1. Add queue name to `QUEUE_NAMES` in `app/shared/infra/queues.server.ts`
2. Create queue producer: `app/features/{feature}/server/{name}-queue.server.ts`
3. Create handler: `app/features/{feature}/jobs/handle-{name}-work.server.ts` (handlers live in a per-feature `jobs/` directory, separate from `server/`)
   - For scoped DB access: use `withScope(congregationId, ...)`
   - For cross-tenant queries: use `unscopedDb` with explicit `where: { congregationId }`
   - For email rendering: wrap in `runInWorkerContext(congregation.locale, congregation.timezone, ...)`
   - Import nothing that only Vite understands: see [Consumer patterns](architecture-conventions.md#consumer-patterns)
4. Register worker in `workers/worker.server.ts` with appropriate concurrency

## Related

- [Notifications](notifications.md) — Notification system architecture
- [Email Templates](email-templates.md) — React Email templates and Resend
- [Architecture](architecture.md) — System design overview
