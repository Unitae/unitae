// Domain limits and time windows.

// Time windows
export const MS_PER_HOUR = 60 * 60 * 1000
export const MS_PER_DAY = 24 * MS_PER_HOUR
export const THREE_DAYS_MS = 3 * MS_PER_DAY
export const FOUR_WEEKS_MS = 28 * MS_PER_DAY

// Session cookie max-age (`cookie.maxAge` is expressed in seconds, not ms)
export const SESSION_MAX_AGE_SECONDS_PROD = 60 * 60
export const SESSION_MAX_AGE_SECONDS_DEV = 60 * 60 * 8

// Import: Prisma default is 5s — bump to survive multi-thousand-row NDJSON
// replays; maxWait grows too so we don't fail to acquire a pool connection.
export const IMPORT_TX_TIMEOUT_MS = 10 * 60 * 1000
export const IMPORT_TX_MAX_WAIT_MS = 30 * 1000

// Saving the territory settings may place every entrance again: a type switched to zones it already had, or the
// telephone type turned on or off.
export const TERRITORY_SETTINGS_TX_TIMEOUT_MS = 60 * 1000

// How long a save on a territory page waits for another one, such as an import, before it is refused with the work kept.
// Below Prisma's 5 s for the whole transaction, which ends on an error page.
export const TERRITORY_SAVE_LOCK_TIMEOUT_MS = 3 * 1000

// Geocoded addresses are stable — 90-day cache TTL.
export const GEOCODER_CACHE_TTL_SECONDS = 60 * 60 * 24 * 90

// Progress / thresholds
// Must equal the number of progress calls in runImport (with importMeetings'); the last 5% is
// reserved for finalization + audit writes after the transaction commits.
export const IMPORT_TOTAL_STEPS = 50
export const IMPORT_PROGRESS_CAP = 95

// Export streams NDJSON up to 90%; the trailing 10% is packaging + upload.
export const EXPORT_PROGRESS_CAP = 90

// How long a congregation's archives stay in storage: each is a full copy of its personal data. The help article
// (congregation-data.md, in each language) and the export_* messages state the export's: change them together.
export const EXPORT_ARCHIVE_KEPT_DAYS = 30
export const EXPORT_ARCHIVE_KEPT_MS = EXPORT_ARCHIVE_KEPT_DAYS * MS_PER_DAY
// An upload is deleted once imported; one never confirmed, or whose import failed, goes the night after a day.
export const IMPORT_ARCHIVE_KEPT_MS = MS_PER_DAY

// Number of alternate results kept on a geocoder hit (top match + N).
export const GEOCODER_MAX_ALTERNATES = 2

// Retention window before a left member is auto-anonymised by the
// retention cron. Members with `leftAt` older than this are scrubbed.
// Six months matches the smallest common EU privacy-law window; a
// per-congregation override is a future wave.
export const DEFAULT_RETENTION_MONTHS = 6

// Retention cron cadence — run daily at 03:00 UTC (quiet hours for
// most subscribers).
export const RETENTION_CRON_HOUR_UTC = 3
export const CAMPAIGN_CRON_HOUR_UTC = 2
// Recurring events are created at 01:00 UTC, before campaigns and retention run.
export const RECURRING_EVENTS_CRON_HOUR_UTC = 1
