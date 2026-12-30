# Unitae - AI Agent Reference

## Project Overview

Unitae is an open-source web application for managing Jehovah's Witnesses congregations. Built as a monolithic React Router v8 application with TypeScript, PostgreSQL (with Row-Level Security for multi-tenancy), Redis, and BullMQ for background processing.

**Stack:** React Router v8 · TypeScript · PostgreSQL · Prisma 7 · TailwindCSS 4 · shadcn/ui · Redis · BullMQ · Biome · Vitest · Playwright

**License:** AGPL-3.0 — 100% open source, revenue from managed hosting at `unitae.app`.

## Business Context

Core features: territory management with the building survey, publisher activity tracking, information board with document management, meeting program scheduling, meeting attendance (counts entered during each meeting, the S-88 card), and congregation settings.

**Multi-tenancy model:** All data rows carry a `congregationId` FK. Tenant isolation is enforced at the database level via PostgreSQL Row-Level Security (RLS) policies — not at the application layer. The `SET LOCAL app.congregation_id` session variable activates scoped queries inside `withScope()`. Without it (login, health, setup), all rows are visible.

**Hosting model:** Unitae is self-hosted: each deployment is run by its operator (see `docs/self-hosting/`).

## Agent Instructions

### Core Principles

1. **ALWAYS read files before modifying** — Never propose changes to code you haven't seen
2. **Follow feature-based architecture strictly**:
   - Public boundary → `features/*/index.ts`, where a feature has one (client-safe re-exports: types, UI, model helpers, schemas) + `features/*/index.server.ts` (server-only re-exports: services, aggregates, queries, workflows). Split enforced by `pnpm test:server-barrel-exports`.
   - Business logic → `features/*/server/*.server.ts` (writes in `*.aggregate.ts`, reads in queries files — see [CQRS-lite](docs/development/architecture-conventions.md#cqrs-lite-readwrite-split-within-a-feature))
   - Route handlers → `features/*/routes/*.tsx`
   - Feature-specific UI → `features/*/ui/`
   - Type definitions → `features/*/model/*.type.ts`
   - Form schemas → `features/*/schemas/*.schema.ts`
3. **Zero inline DB writes in routes** — `db.*.create()`, `db.*.update()`, `db.*.delete()` calls belong in service functions, never in route loaders or actions
4. **Cross-feature imports only via the two barrels** — `~/features/X` for client-safe things (types, UI, model helpers); `~/features/X/index.server` for server functions. Never deep-import into another feature's `server/`, `ui/`, or `model/`. The only exemption is `features/dashboard/`, the documented cross-feature aggregator. See [Architecture Conventions](docs/development/architecture-conventions.md#feature-boundary-rule).
5. **Always use `withScopeFromContext`** — Every authenticated route that touches the DB must wrap its logic in `withScopeFromContext(context, async db => { ... })`
6. **Thread `actorId`** — Every service function that writes data must accept `actorId: number` and call `audit()` after the write
7. **No `throw redirect()` in service functions** — Redirects are only allowed in route guards, middleware, and session validation
8. **Black-box testing** — Assert on observable outcomes; never spy on implementations
9. **TypeScript strict mode** — Never use `any`; always define proper interfaces
10. **Mutations to aggregate-owned entities go through the aggregate** — `Member`, `Attribution`, and `PioneerEnrolment` invariants live in `*.aggregate.ts` / `*.policy.ts` files (see `AGGREGATE_MODELS` in `scripts/check-aggregate-boundaries.ts` for the enforced list). Direct `db.member.update`/`db.attribution.create` outside those files fails `pnpm test:aggregate-boundaries`.
11. **Follow TDD when the architecture-conventions doc requires it** — for new service functions (`app/features/*/server/`) and bug regressions, **write the failing test first**, run it, **watch it fail**, then implement. Do not author the test and the code in the same save. See [Architecture Conventions › TDD Discipline](docs/development/architecture-conventions.md#tdd-discipline) — colocation is enforced by `pnpm test:service-test-coverage`, coverage floor by the vitest threshold.
12. **Review the help when a feature changes** — creating or changing a feature means re-reading its help articles in the same change, not later. Articles live in `app/features/help/content/{fr,en,pt-PT}/<slug>.md`, one per task, in every language, and follow the permission of their feature (see the table under [In-app help](#in-app-help)). A feature with no article yet gets one, or a reviewed reason why not. A change to a screen an article captures means retaking that capture (`pnpm build:help-captures --only <id>`, see `scripts/help-captures/README.md`).

### After Making Changes

Run the complete quality check:

```bash
pnpm test:unit && pnpm test:lint && pnpm test:typecheck
```

New service files must have a co-located test — verify with:

```bash
pnpm test:service-test-coverage
```

For integration tests (require a live database):

```bash
pnpm test:integration
```

### Security Rules

- **Never commit secrets** — All sensitive config must use environment variables
- **Never commit `.env` files** — Local overrides only, never tracked
- **RLS enforces tenant isolation** — Do not rely solely on application-layer `congregationId` filtering; `withScope()` is mandatory for scoped queries
- **Validate user input at boundaries** — Use Conform + Zod schemas in route actions; service functions trust their callers
- **`requireParamId()`** — Always use this utility for parsing route params, never `parseInt` or `Number()` directly

## Project Structure

```
app/
├── root.tsx, entry.*, routes.ts, tailwind.css   # App shell
├── shell/                    # Shell routes (health, consent, privacy, suspended, cron.*)
├── features/
│   ├── absences/             # Members' days off: the absence form, my absences, the programme absences page
│   ├── authentication/       # Login, session, password reset, consent, profile
│   ├── attendance/           # Meeting attendance: counts at each meeting, S-88 card, branch report, meetings added or removed afterwards
│   ├── congregation/         # Custom role CRUD (congregation/roles/*)
│   ├── dashboard/            # Dashboard stats and urgent items
│   ├── display-board/        # Document management, PDF upload, dynamic docs
│   ├── events/               # Meeting events, programme assignments, recurring meetings
│   ├── help/                 # In-app help articles (content/{fr,en,pt-PT}), the “?” entry points
│   ├── notifications/        # Notification events, preferences, the flush (cron route /cron/process-notifications)
│   ├── publishers/           # Publisher CRUD, groups, activity reports
│   ├── speakers/             # Visiting speakers: lists received, our list, speaker directory, PDF lists
│   ├── settings/             # User management, congregation config, data transfer
│   ├── territories/          # Buildings, entrances, attributions, PDF, maps
│   └── workbook/             # Midweek workbook: the PDF read on the device, the kept issues, the proposal on “Edit the schedule”
├── shared/
│   ├── auth/                 # requireAuth middleware, route context helpers
│   ├── constants/            # limits, retention windows, shared numeric constants
│   ├── domain/               # audit, congregation, consent, retention, setup, roles
│   ├── emails/               # Shared email layout and building blocks
│   ├── errors/               # AppError hierarchy (NotFoundError, ConflictError, …)
│   ├── infra/                # db, redis, mailer, file-storage, logger, queues
│   ├── middleware/           # origin-check, security-headers (requireAuth lives in auth/)
│   ├── types/                # permission, role, entrance, publisher-type and setting-key types
│   ├── ui/                   # Shared components (shadcn/ui + PageHeader, RelativeTime, …)
│   │   └── hooks/            # use-debounced-value, use-online-status, use-unsaved-changes, …
│   └── utils/                # env, pagination, params, locale-scope, cron, relative-time
├── database/                 # schema.prisma, migrations/, seed.ts, generated/ (gitignored)
└── tests/
    ├── e2e/                  # Playwright specs + helpers
    └── vitest.config.integration.ts
```

## Where to Find Things

| What                                                          | Where                                                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Database schema                                               | `app/database/schema.prisma`                                                                                  |
| Auth middleware (`requireAuth`)                               | `app/shared/auth/middleware.server.ts`                                                                        |
| Origin + security-header middleware                           | `app/shared/middleware/origin-check.server.ts`, `app/shared/middleware/security-headers.server.ts`            |
| Route context helpers                                         | `app/shared/auth/route-context.server.ts`                                                                     |
| DB scope wrapper                                              | `app/shared/infra/db.server.ts` → `withScope()`                                                               |
| Audit trail                                                   | `app/shared/domain/audit.server.ts`                                                                           |
| File storage (S3/local)                                       | `app/shared/infra/file-storage.server.ts`                                                                     |
| Background queue                                              | `app/shared/infra/queues.server.ts`                                                                           |
| BullMQ worker                                                 | `app/workers/worker.server.ts`                                                                                |
| i18n messages                                                 | `app/i18n/paraglide/messages.js` (generated)                                                                  |
| Route definitions                                             | `app/routes.ts`                                                                                               |
| Shared UI components                                          | `app/shared/ui/`                                                                                              |
| AppError classes                                              | `app/shared/errors/app-error.server.ts`                                                                       |
| Permission enum                                               | `app/shared/types/permission.ts`                                                                              |
| Role helpers (display names, built-in keys, custom-role CRUD) | `app/shared/types/role.ts`, `app/shared/domain/built-in-roles.server.ts`, `app/shared/domain/roles.server.ts` |
| Territory edit map — which entrances show as candidates       | `app/features/territories/server/map-visibility.ts`                                                           |

## Build and Test Commands

```bash
# Development
pnpm start:dev              # Start dev server with HMR
pnpm start:worker           # Start BullMQ worker (separate terminal)
pnpm start:emails           # React Email preview server

# Build
pnpm build                  # Production build
pnpm build:format           # Auto-format and lint with Biome (--write)
pnpm build:db               # Regenerate Prisma client

# Quality checks (run all three before committing)
pnpm test:unit              # Vitest unit tests
pnpm test:unit:watch        # Watch mode
pnpm test:unit:coverage     # With coverage report
pnpm test:integration       # Integration tests (requires live DB)
pnpm test:e2e               # Playwright E2E tests
pnpm test:lint              # Biome check: formatting, lint and import order
pnpm test:typecheck         # react-router typegen + tsc

# Architecture guards (all gate CI — run before pushing a structural change)
pnpm test:boundaries              # Cross-feature import boundaries
pnpm test:aggregate-boundaries    # Aggregate ownership + CQRS-lite split
pnpm test:tenant-scoping          # Bare-id queries that skip congregation scoping
pnpm test:server-barrel-exports   # index.ts / index.server.ts client/server split
pnpm test:service-test-coverage   # Co-located test for every service file
pnpm test:file-sizes              # File-size budgets
pnpm test:permission-coverage     # Every permission is checked somewhere (and none is orphaned)
pnpm test:action-permissions      # Route actions check the permission they need

# Database
pnpm prisma generate        # Regenerate client after schema changes
pnpm prisma migrate deploy  # Apply migrations (prod / CI)
pnpm prisma db seed         # Seed initial roles and default data

# Infrastructure (dev)
docker compose -f docker/docker-compose.dev.yml up -d
```

## Code Style Guidelines

Enforced by **Biome 2.6.11** (`pnpm build:format` auto-fixes most issues):

- **Quotes:** Single quotes in JS/TS, double quotes in JSX attributes
- **Line width:** 120 characters
- **Trailing commas:** Everywhere
- **Semicolons:** Only when required (ASI)
- **Indentation:** 2 spaces
- **Array syntax:** Shorthand `string[]` not `Array<string>`
- **No `console.log`** in production code — use `createLogger()` from `~/shared/infra/logger.server`
- **Naming:** camelCase for variables/functions, PascalCase for types/components, CONSTANT_CASE for constants; naming convention is turned off for `*.server.ts`, route files, and test files (Prisma compound keys use a hybrid format)
- **Language:** French for all UI text and user-facing strings; English for code, comments, commits, PRs, documentation

### File naming

| Pattern                   | Purpose                                                                                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `*.server.ts`             | Server-only code (not importable from client bundles)                                                                                                                                    |
| `*.aggregate.ts`          | Aggregate root — owns mutations + invariants for a domain entity (e.g., `member.aggregate.ts`)                                                                                           |
| `*.workflow.ts`           | Cross-aggregate orchestration for a single user action (e.g., `anonymize-member.workflow.ts` calls both `memberAggregate.anonymize` and `attributionAggregate.markReturnedForPublisher`) |
| `*.queries.ts`            | Read-only query helpers (CQRS-lite read side)                                                                                                                                            |
| `*.policy.ts`             | Pure-function invariant checks shared across mutators (e.g., `event-status.policy.ts`)                                                                                                   |
| `*.type.ts`               | TypeScript type/interface definitions                                                                                                                                                    |
| `*.schema.ts`             | Conform + Zod form validation schemas                                                                                                                                                    |
| `*.routes.ts`             | Route configuration                                                                                                                                                                      |
| `*-queue.server.ts`       | BullMQ queue definitions                                                                                                                                                                 |
| `handle-*-work.server.ts` | Background job handlers                                                                                                                                                                  |
| PascalCase `.tsx`         | React components                                                                                                                                                                         |
| camelCase `.ts`           | Utilities and services                                                                                                                                                                   |

### File-size budgets

Files have soft (warning) and hard (CI failure) line limits. See [Architecture Conventions › File-size Budgets](docs/development/architecture-conventions.md#file-size-budgets) for the full table. Quick reference:

| Pattern                         | Soft | Hard |
| ------------------------------- | ---- | ---- |
| `*.server.ts(x)`, `*.aggregate.ts`, any file in `server/` or `jobs/` | 200  | 350  |
| Route `*.tsx`                   | 150  | 300  |
| Component `*.tsx`               | 200  | 400  |

Tests and generated code are exempt.

### Pre-commit and pre-push hooks

`lefthook` runs two stages (see `lefthook.yml` for the exact commands):
- **Pre-commit** (fast — keeps the inner loop tight): Biome check on staged JS/TS/JSON files + unit tests for changed files.
- **Pre-push** (heavier — catches before CI): typecheck, file sizes, and the architecture guards (boundaries, aggregate boundaries, tenant scoping, permission coverage, action permissions, server barrel exports, service test coverage).

Installed automatically via `pnpm install` (triggers `lefthook install` from the `prepare` script). `--no-verify` is allowed only when the hook itself is broken; CI gates the merge regardless of bypass.

## Testing Strategy

**Unit tests** (`*.server.test.ts` or `*.test.ts` co-located with source):
- Vitest with `vi.mock()` for `db.server`, `redis.server`, external services
- Assert on return values and thrown errors — never on spy call counts
- Use sentinel values (e.g., unique IDs) to distinguish test data from coincidental matches
- For client hooks: shim `globalThis.window`, mock `react-router` entirely

**Integration tests** (`*.integration.test.ts`):
- Use `PrismaPg` adapter + `testDb.$transaction` + `SET LOCAL app.congregation_id`
- Create isolated test congregations with `Date.now()` suffix
- Always clean up in `afterAll` — delete in FK dependency order (attributions before territories, etc.)
- Tests are order-independent: each test sets up its own state

**E2E tests** (`app/tests/e2e/*.spec.ts`):
- Playwright against a running application
- Auth helper in `app/tests/e2e/helpers/auth.ts`
- Use `test.skip()` gracefully when optional features are absent
- `E2E_USER_EMAIL` / `E2E_USER_PASSWORD` env vars for credentials

### TDD expectations

Test-Driven Development applies to two situations specifically:

- **New service functions** — write the test first. The test describes the contract; the implementation conforms to it.
- **Bug regressions** — write a failing test that reproduces the bug _before_ writing the fix. The test stays as a regression guard.

Aggregate invariant tests should aim for 100% branch coverage of the `_assert*` helpers. TDD is **not** required for route components, glue code, or migrations. See [Architecture Conventions › TDD Discipline](docs/development/architecture-conventions.md#tdd-discipline) for the full rules.

## Architecture Patterns

### Service layer

Routes call service functions; service functions call Prisma. No Prisma calls in route loaders/actions.

```typescript
// features/territories/server/delete-territory.server.ts
export async function deleteTerritory(db: TransactionClient, id: number, congregationId: number, actorId: number) {
  const territory = await db.territory.findFirst({ where: { id } })
  if (!territory) return null

  await db.territory.delete({ where: { id } })

  audit({ action: AuditAction.TerritoryDeleted, congregationId, actorId, entityType: 'Territory', entityId: id })
  return territory
}

// In the route action:
return withScopeFromContext(context, async db => {
  const result = await deleteTerritory(db, id, user.congregationId, user.id)
  if (!result) throw redirect('/territories')
  return redirect('/territories')
})
```

### Authentication & authorization

```typescript
// Layout route — the _required arg is deprecated and ignored
export const middleware = [requireAuth()]

// Route loader/action
const user = context.get(userContext)
const permissions = context.get(permissionsContext)
requirePermission(permissions, Permission.CanManageTerritories) // throws a redirect to '/' when missing
```

**Auth model:** `Permission` (48 entries, in `app/shared/types/permission.ts`) is the unit of access. **Roles** (DB table) bundle permissions and are assigned to users. Three kinds: **identity** roles synced from `Member` flags (`BUILT_IN_ROLE_KEYS`), **system** roles granted by hand (`SYSTEM_ROLE_KEYS`, currently just `admin`), and **custom** roles a Roles Manager creates. Identity and system roles both carry `isBuiltIn` — use `isIdentityRoleKey()` when the question is which side a role attaches to, since `isBuiltIn` only means "undeletable". A role is the _only_ way a permission reaches an account: the direct `CongregationUserPermission` edge was dropped in #149, so never reintroduce a user→permission write. `requireAuth()` runs `resolveEffectivePermissions` and stores the user's full granted set in `permissionsContext`; the legacy `_required` parameter is retained for call-site compatibility but no longer filters anything. See `docs/development/permissions-and-roles.md`.

**Two-factor (TOTP):** opt-in per user. `UserAccount.twoFactorSecret` stores the AES-256-GCM ciphertext of the base32 seed (`null` = never enrolled) and `twoFactorEnabledAt` stays `null` while enrollment is pending. An enrolled user's login lands on `authentication/routes/two-factor-challenge.tsx` before the session is issued — anything that changes the login path must keep that hop intact. Server side: `totp.server.ts`, `start-two-factor-enrollment.server.ts`, `verify-two-factor-challenge.server.ts`.

### Form validation

```typescript
// Schema: features/territories/schemas/territory.schema.ts
export const territorySchema = z.object({ number: z.string().min(1) })

// Action:
const submission = parseWithZod(formData, { schema: territorySchema })
if (submission.status !== 'success') return submission.reply()
```

### Error handling

Service functions return `null` for not-found; throw `AppError` subclasses for business rule violations. Routes decide whether to redirect or show an error.

```typescript
// Service: throw for violations
if (duplicate) throw new ConflictError('Territory number already exists')

// Route: handle null → redirect
const territory = await getTerritory(db, id)
if (!territory) throw redirect('/territories')
```

### Audit trail

```typescript
// After every write in a service function:
audit({
  action: AuditAction.TerritoryUpdated,
  congregationId,
  actorId,
  entityType: 'Territory', // Prisma model name
  entityId: territory.id,
  metadata: { changes },
})
```

`audit()` is fire-and-forget (never throws). Use `auditInTransaction(tx, entry)` only when atomicity is required.

### Multi-tenancy / RLS

```typescript
// withScope sets SET LOCAL app.congregation_id for the duration of the transaction
await withScope(congregationId, async db => {
  return db.territory.findMany()  // RLS returns only this congregation's territories
})

// In routes, prefer the context helper:
return withScopeFromContext(context, async db => { ... })
```

**RLS policy rule:** Always use `CASE WHEN NULLIF(current_setting(...), '') IS NULL THEN true ELSE ... END` — never `OR` (optimizer may reorder branches). See `docs/development/row-level-security.md`.

## Common Pitfalls to Avoid

- ❌ **Don't put business logic in routes** — Delegate to service functions in `features/*/server/`
- ❌ **Don't write `db.*.create/update/delete` in route files** — Zero inline DB writes in routes
- ❌ **Don't bypass aggregates** — `db.member.update`, `db.attribution.create`, etc. outside their respective `*.aggregate.ts` files fails `pnpm test:aggregate-boundaries`. Call the aggregate's exported function instead. Allowlist: `import-*.server.ts` orchestrators, `*.test.*` files, and `app/tests/` infra.
- ❌ **Don't mix reads and writes in one file** — `*.aggregate.ts` files do not export `findMany`/`count`/`aggregate` helpers (single-row `findFirst`/`findUnique` are fine for preconditions); query files do not call `create`/`update`/`delete`. See [CQRS-lite](docs/development/architecture-conventions.md#cqrs-lite-readwrite-split-within-a-feature).
- ❌ **Don't deep-import another feature** — Import from `~/features/X` (client-safe) or `~/features/X/index.server` (server-only), not `~/features/X/server/...` or `~/features/X/ui/...`. Enforced by `pnpm test:boundaries` + `pnpm test:server-barrel-exports`.
- ❌ **Don't `throw redirect()` from service functions** — Only in route guards and middleware
- ❌ **Don't use `findUnique` on compound keys** — `Setting` and `EventTemplate` have `[key, congregationId]` compound unique; use `findFirst({ where: { key } })` instead
- ❌ **Don't use `prisma migrate dev` in CI/scripts** — Non-interactive; use `migrate diff` + `migrate deploy`
- ❌ **Don't add `.server.ts` to files in `features/*/model/`** — These are shared between client and server; the suffix causes bundler errors
- ❌ **Don't read flash messages in individual route loaders** — The authenticated layout already reads them; double-reading causes duplicate toasts
- ❌ **Don't omit `congregationId` in `db.*.create()`** — Pass the real value explicitly (`congregationId: params.congregationId`). RLS _filters_ reads and blocks cross-tenant writes, but it does not populate the column on insert. (An older `congregationId: 0 as number` placeholder convention is gone — it appears nowhere in the codebase.)
- ❌ **Don't use `any` type** — TypeScript strict mode is enforced everywhere except explicit `noExplicitAny` suppressions
- ❌ **Don't create circular imports between features** — Features must be independent; use `shared/` for cross-feature utilities

## Gotchas

- **Read workbooks with `workbook.xlsx.load`, never exceljs's streaming reader.** `package.json` forces `unzipper` 0.12 (and `glob` 14) under exceljs 4.4.0 to clear two advisories; exceljs's `stream.xlsx.WorkbookReader` fails with that unzipper ("Cannot read properties of undefined (reading 'sheets')"), while writing and the in-memory `xlsx.load` work. The app only writes workbooks today.
- **Never hard-code a locale** (`'fr-FR'`, `'fr'`) in `Intl`, `toLocale*` or `localeCompare` calls — pass `getLocale()`. French is `DEFAULT_LOCALE` (`shared/utils/language.ts`); Paraglide's `baseLocale` is English and only means "fallback for a missing message". See `docs/development/internationalization.md`.
- **`.env` files are not readable** via the Read tool or `cat` — derive env vars by grepping `process.env\.` in `app/`.
- **Job handlers** live in `app/features/{feature}/jobs/handle-*-work.server.ts`, not under `server/`. Worker imports them from `app/workers/worker.server.ts`.
- **Email templates** are colocated per feature (`app/features/{feature}/emails/*.tsx`); the `pnpm start:emails` dev server is configured with `--dir app/features`.
- **Built-in role memberships are auto-synced** from `Member` flags (`isPublisher`, `type`, `isMale`, `baptismDate`, `isAnointed`, `isHelder`, `isServant`, `leftAt`). All `Member` mutations go through `app/features/publishers/server/member.aggregate.ts`, which calls `syncBuiltInRoleAssignments` internally after each change. Route code uses the aggregate's exports: `memberAggregate.setLifecycle('left'|'returned'|'active'|'inactive')`, `updateIdentity` (which also switches between student and publisher), etc. Only the orchestrators that create or change accounts call `syncBuiltInRoleAssignments` directly (registration and first-account setup, account import, the pioneer enrolment workflow). A person's roles live on `MemberRoleAssignment` — identity roles and roles given by hand (with their seat), login or not; `UserRoleAssignment` only holds `admin` and the roles of accounts without a record. Write them through `shared/domain/role-assignments.server.ts`.
- **Member anonymize preconditions** (Wave 8): `memberAggregate.anonymize` throws `ConflictError` if the member is a `PublisherGroup.responsible` — the FK is required + unique in the schema, so admins must reassign the group's responsibility first. On success it nulls `Member.publisherGroupId` and clears any `PublisherGroup.deputyId` pointing at the member.
- **Schedules and items**: parts and duties are `Item` rows in their event's schedule of their kind (`scheduleId` required, held to the event by a composite key on `(scheduleId, eventId)`); a template part or duty is a `TemplateItem` in its `ScheduleTemplate` (`scheduleTemplateId` required). A type (`EventTemplate`) stands for its schedule templates through `EventKindScheduleTemplate`; a writer that takes a type writes into its first schedule template of the item's sort, made by `ensureKindScheduleTemplate`. Writers take an `ItemOwner` (`template-owner.ts`). Rules, rights and visibility: `docs/development/events.md`.
- **The old item tables are gone**: `TemplatePart`, `TemplateServicePart`, `EventPart`, `EventServicePart`, their allowed-role and room tables, `TemplateResponsible`, `Event.status`, the type's own weekday, hours and flags, and the items' legacy keys were dropped, and so were the mirror triggers. Old migration tests that read the dropped shapes recreate them as stand-ins through `app/database/migrations/stand-ins.ts`.
- **Member vs UserAccount FK rule of thumb**: action requires login → `UserAccount`; subject is a person in the congregation → `Member`. See `docs/development/coding-conventions.md` for the full table.

## Known gaps

- **Pre-2.0 archive import**: handled by `migrateLegacyUsersNdjson` (`app/features/settings/server/migrate-legacy-users-ndjson.server.ts`, called from `import-congregation.server.ts`) — v1.x archives are split into `members.ndjson` + `user-accounts.ndjson` in memory before the regular import path runs. Placeholder-email accounts (`*.placeholder.unitae.app`) are dropped on the fly.
- **Retention cron** (Wave 8): a daily BullMQ scheduled job (`app/features/settings/jobs/handle-retention-work.server.ts`) auto-anonymizes members whose `leftAt` is older than `DEFAULT_RETENTION_MONTHS` (6). Runs at `RETENTION_CRON_HOUR_UTC` (03:00 UTC). Skips group responsibles with a warning log (they need admin reassignment first — anonymize would throw `ConflictError`). Per-congregation override for the retention window is a future wave.

## Environment Configuration

Minimum required `.env`:

```ini
DB_URL="postgresql://unitae:unitae@localhost:5432/unitae_dev"
DB_RUNTIME_URL="postgresql://unitae_app:unitae_app@localhost:5432/unitae_dev"  # Non-superuser for RLS enforcement
UNITAE_SESSION_SECRET="a-long-random-string"
REDIS_HOST="localhost"
REDIS_PORT="6379"
RESEND_API_KEY="re_..."                # Email sending
```

Optional:

```ini
UNITAE_MAP_TILES=""                    # Base map of the territory maps: PMTiles path, s3://bucket/key or https URL (docs/self-hosting/maps.md)
GOOGLE_MAPS_API_KEY=""                 # Server only: PDF map page, proximity search
GOOGLE_MAPS_MAP_ID=""                  # Style of the PDF map page
S3_ENDPOINT=""                         # S3-compatible storage (fallback: local ./content/uploads/)
S3_BUCKET=""
S3_ACCESS_KEY=""
S3_SECRET_KEY=""
UNITAE_MULTI_TENANT="true"             # Several congregations on one instance; opens /register (docs/self-hosting/multi-tenant.md)
UNITAE_COOKIE_DOMAIN=".example.com"    # Session cookie shared by the congregations' subdomains
UNITAE_OPEN_DATA_ALLOWLIST=""          # Extra comma-separated hosts for BANO sync (SSRF allowlist), added to the built-in OPEN_DATA_DEFAULT_HOSTS defaults
LOGIN_RATE_LIMIT_IP_MAX="10"           # Max failed login attempts per client IP per 15 min (default 10)
LOGIN_RATE_LIMIT_GLOBAL_MAX="100"      # Max failed login attempts instance-wide per 15 min (default 100)
```

**Prisma config:** Uses `prisma.config.ts` with `import 'dotenv/config'` — no `url` field in `schema.prisma`.

## Troubleshooting

| Issue                                                           | Solution                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Cannot find module '~/database/generated/...'`                 | Run `pnpm prisma generate`                                                                                                                                                                                                                                                                                |
| Lint errors after schema changes                                | Run `pnpm build:format` to auto-fix most; check for new `biome-ignore` needs                                                                                                                                                                                                                              |
| Integration tests fail with RLS errors                          | Ensure `DB_RUNTIME_URL` points to the `unitae_app` role (not superuser)                                                                                                                                                                                                                                   |
| `Refusing to run integration tests: …must carry a "test" token` | The suite truncates data, so it only runs against a disposable database. Point **both** `DB_URL` and `DB_RUNTIME_URL` at e.g. `unitae_test` — `DB_RUNTIME_URL` is often exported from a shell profile and left on `unitae_dev`. See [Testing](docs/development/testing.md#the-database-these-run-against) |
| `prisma migrate dev` hangs in terminal                          | Use `prisma migrate diff --script` + manual migration + `prisma migrate deploy`                                                                                                                                                                                                                           |
| Session not persisting in dev                                   | Check `UNITAE_SESSION_SECRET` is set; cookie lifetime is 8h in dev, 1h in prod                                                                                                                                                                                                                            |
| Port already in use                                             | `lsof -i :5173` (dev server) or `lsof -i :9090` (worker health)                                                                                                                                                                                                                                           |
| Worker not processing jobs                                      | Start with `pnpm start:worker`; check Redis connection via `REDIS_HOST`/`REDIS_PORT`                                                                                                                                                                                                                      |
| `compound key` TypeScript error                                 | Pass `congregationId` explicitly in the `data` of the create call; for `where` on a compound unique use the generated key (e.g. `id_congregationId: { id, congregationId }`)                                                                                                                              |
| Flash toast appearing twice                                     | Remove `session.flash()` reads from individual route loaders — layout handles it                                                                                                                                                                                                                          |

## In-app help

“Help” (`/help`, from the account menu) ships with the app, in French, English and European Portuguese. The articles are Markdown files in `app/features/help/content/{fr,en,pt-PT}/`, one per task, with a frontmatter block: `slug`, `title`, `summary`, `module`, `permission`, `keywords`, `related`, `order`. `permission` is the name of the `Permission` member the feature needs, several comma-separated when the feature opens to any of them, or `none`. `GroupLeader` among them opens the article to a group's overseer and assistant too, who hold no right for their group (`helpReaderFor` reads it from the account's record). `ScheduleResponsible` opens it to whoever holds a role a schedule template or an event kind names, who acts on its schedules or its events without a right (`answersForProgrammesOf` in the events feature, read once per request through `responsibilitiesOf`); `KindResponsible` opens it to an event kind's responsible only (`responsibilitiesOf().kinds`), as the repetitions' page does. The shell computes both only for a reader its rights do not already let in. A reader without it never sees the article, nor its search hits or links, and no permission is ever changed to show help.

A “?” goes in the header's `help` slot (`<PageHeader help={<HelpEntryButton slug="…" />} />`, or `SettingsHeader`), which puts it at the far right of the top bar and at the end of the title's row on a phone. Its page and every layout with a loader above it export `skipRevalidationForHelpPanel as shouldRevalidate` from `~/features/help`, so opening the panel fetches the article only. A page that writes its own `shouldRevalidate` starts it with `if (onlyHelpPanelChanged(args)) return false`. The publisher record draws its own title row (`RecordHeader`), so it takes the “?” twice: in `PageTopbar`'s `help` and in `RecordHeader`'s, which shows on a phone only. A page serving several rights may put a component of its own named `…Help` in the slot, choosing the article of the first right the reader holds (“Manage the board”). The organigram's screens take it for their top bar and their heading (`OrgHeading`, phone only). The territory editor and “Create in bulk” do the same as the record: `TerritoryEditor` and `TerritoryBatchCreator` take a `help` for their column's title row.

`app/features/help/entry-points.test.ts` is the authoritative wiring: it scans the app source for every `<HelpEntryButton slug="…" />` and fails unless each one is pinned there and ships in every language. Keep this table in step with it.

| “?” on                                                                                               | Route                                                                              | Opens                                                             | Permission                                                                |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------- |
| My absences                                                                                           | `/me/days-off`                                                                     | `absences`                                                        | none                                                                      |
| My territories                                                                                        | `/me/territories`                                                                  | `my-territories`                                                  | none                                                                      |
| Territoires, new territory                                                                             | `/territories`, `/territories/territory/new`                                       | `create-territory`                                                | `CanManageTerritories`                                                    |
| A territory's page                                                                                     | `/territories/territory/:id/view`                                                  | `territory-card`                                                  | `CanViewTerritories`                                                      |
| Modifier a territory                                                                                   | `/territories/territory/:id/edit`                                                  | `split-territory`                                                 | `CanManageTerritories`                                                    |
| Create in bulk                                                                                           | `/territories/buildings/split-territories`                                         | `batch-territories`                                               | `CanPlanTerritorySplits`                                                  |
| Assignments, Assign a territory                                                                  | `/territories/attributions`, `/territories/attributions/new/available-territories` | `territory-attributions`                                          | `CanManageTerritoryAttributions`                                          |
| Statistics                                                                                           | `/territories/stats`                                                               | `territory-stats`                                                 | `CanManageTerritories`                                                    |
| Information board                                                                                    | `/board`                                                                           | `board-read`                                                      | `CanViewBoard`                                                            |
| Manage the board (one article per right, first held: upload, live documents, sections or order, reads) | `/board/documents`                                                                 | `board-add-pdf`, `board-dynamic`, `board-sections`, `board-reads` | each its own                                                              |
| Upload a PDF                                                                                      | `/board/documents/new`                                                             | `board-add-pdf`                                                   | `CanUploadBoardDocuments`                                                 |
| Live document, new and edit                                                                       | `/board/documents/new-dynamic`, `/board/dynamic/:id/edit`                          | `board-dynamic`                                                   | `CanManageDynamicBoardDocuments`                                          |
| Section, new and edit                                                                                  | `/board/sections/new`, `/board/sections/:id/edit`                                  | `board-sections`                                                  | `CanConfigureBoardSections, CanOrganiseBoardDocuments`                    |
| Campaigns                                                                                              | `/territories/attributions/campaigns`                                              | `campaign-create`                                                 | `CanManageTerritoryCampaigns`                                             |
| Building survey                                                                                            | `/territories/buildings`                                                           | `prospection`                                                     | `CanViewProspection`                                                          |
| Settings › Territories                                                                                 | `/settings/territories`                                                            | `territories-settings`                                            | `CanConfigureTerritorySettings`                                           |
| Settings › Territory types | `/settings/territory-types` | `territory-types` | `CanConfigureTerritorySettings` |
| Settings › Users                                                                                | `/settings/users`                                                                  | `invite-user`                                                     | `CanManageUsers, CanManagePublishers`                                     |
| An account, Settings › Roles and permissions                                                          | `/settings/users/:id`, `/settings/roles`                                           | `give-rights`                                                     | `CanManageUsers, CanConfigurePermissions`                                 |
| Settings › Import and export                                                                            | `/settings/data`                                                                   | `congregation-data`                                               | `CanExportCongregationData, CanImportCongregationData`                    |
| Settings › Audit log                                                                             | `/settings/audit-log`                                                              | `audit-log`                                                       | `CanConfigureCongregation`                                                |
| Settings › Schedule templates                                                                         | `/settings/schedule-templates`                                                     | `schedule-templates`                                              | `CanManageProgramTemplates`                                               |
| Organization chart, Teams                                                                                  | `/congregation/roles/organigram`, `/congregation/roles`                            | `organigram`                                                      | `CanViewRoles, CanManageRoles`                                            |
| My account › Profile                                                                                    | `/me/profile`                                                                      | `calendar-feed`                                                   | none                                                                      |
| My account › Preferences                                                                               | `/me/preferences`                                                                  | `language`                                                        | none                                                                      |
| My account › Security                                                                                  | `/me/security`                                                                     | `password`                                                        | none                                                                      |
| My account › Notifications                                                                             | `/me/notifications`                                                                | `notifications`                                                   | none                                                                      |
| My account › Privacy                                                                           | `/me/privacy`                                                                      | `my-data`                                                         | none                                                                      |
| Visiting speakers › Lists received                                                                    | `/programs/external-speakers`                                                      | `external-speakers`                                               | `CanViewExternalSpeakers, CanManageExternalSpeakers`                      |
| Visiting speakers › Our list                                                                      | `/programs/external-speakers/ours`                                                 | `external-speakers`                                               | `CanViewExternalSpeakers, CanManageExternalSpeakers`                      |
| Recurring events                                                                                  | `/programs/repetitions`                                                            | `repetitions`                                                     | `CanManagePrograms, KindResponsible`                                      |
| Attendance, today's meetings (enter only)                                                              | `/attendance`                                                                      | `attendance-entry`                                                | `CanRecordAttendance, CanCorrectAttendance`                               |
| Attendance, service year                                                                               | `/attendance`                                                                      | `attendance-s88`                                                  | `CanViewAttendance`                                                       |
| Proclamateurs, new publisher, publisher record                                                         | `/publishers`, `/publishers/new`, `/publishers/:id/view`                           | `publisher-arrivals-departures`                                   | `CanManagePublishers, CanManagePublisherLifecycle`                        |
| Field service groups, new and edit                                                                   | `/groups`, `/groups/new`, `/groups/:id/edit`                                       | `groups`                                                          | `CanViewPublishers, CanManagePublisherGroups`                             |
| A group's page (“My group” too)                                                                    | `/groups/:id/view`                                                                 | `field-service-reports`                                           | `CanRecordActivity, CanCorrectActivity, CanManagePublishers, GroupLeader` |
| Activity › Reports                                                                                    | `/publishers/activity`                                                             | `field-service-reports`                                           | same                                                                      |
| Activity › Pioneers                                                                                   | `/publishers/activity/pioneers`                                                    | `pioneers`                                                        | `CanViewActivity, CanManagePublishers`                                    |

Articles without a “?” are reached from the index, the search and related links only: `my-parts` (none: a person's parts show on the home page, the board and in e-mails, none of them a page of their own), `schedules` (`CanManagePrograms, CanPublishPrograms, CanAssignProgramParts, ScheduleResponsible`: a meeting's schedules, published, added, renamed, deleted, edited and its kind changed; the event page has no “?” yet), `two-step-verification` (none: the Security page's “?” opens `password`, which links to it), `phone-territories` and `bano` (`CanConfigureTerritorySettings`), `board-download` (`CanViewBoard`), `board-versions` (`CanReviewBoardDocuments, CanUploadBoardDocuments`: the document history on `/board/documents/:id/edit`, which an uploader opens on the documents they uploaded), `emergency-roster` (`CanViewEmergencyInfo, CanManageEmergencyInfo, GroupLeader`: the roster is a button on the publishers list and the group page, whose “?” open their own tasks), `activity-exports` (`CanViewActivity, CanRecordActivity`: Activity's “?” opens the reports), `reset-two-step` (`CanManageUsers`: an account's “?” opens `give-rights`, which links to it), `board-events-list` (`CanManageDynamicBoardDocuments`: the “Events list” of “Manage the board”, reached from `board-dynamic`), `workbook` (`CanManagePrograms, ScheduleResponsible`: filling a midweek programme from the workbook on « Modifier le planning », reached from `schedules`).

Each module in `app/features/help/model/help.type.ts` (`HELP_MODULES`) groups its articles under the label of its entry: the sidebar label, or “My account” for `account`, listed last. Articles are read as data: the body is rendered on the server with raw HTML disabled, so an article cannot inject markup.

An article shows captures of the app as `![what it shows](capture:<id>)`, and no other image. Each capture exists per language and per theme (`public/help-captures/<locale>/<id>.webp` and `<id>.dark.webp`); the page shows the one matching the `.dark` class, and only that one downloads. Each capture is a button that opens it at its own size in a dialog (`HelpCaptureDialog`), since the side panel and a phone shrink it. `scripts/capture-help.ts` takes them from a sample congregation and records each one's size and date in `app/features/help/content/captures.json`. The loader refuses a capture without alt text or missing in either language, and a test refuses a capture no article shows.

## Commit Message Format

Follow conventional commits:

```
<type>(<scope>): <description>

[optional body]

[optional footer]
```

**Types:**

- `feat`: New feature
- `fix`: Bug fix
- `refactor`: Code refactoring
- `test`: Adding tests
- `docs`: Documentation changes
- `chore`: Maintenance tasks
- `build`: Build system or dependency changes
- `perf`: Performance improvement

**Examples:**

```
feat(territories): add favourite toggle for attributions

fix(auth): resolve session expiry on concurrent requests

refactor(publishers): extract activity aggregation to service function

test(settings): add integration tests for update-user role replacement

chore(lint): configure Biome overrides to eliminate per-line suppressions

build(deps): bump Prisma from 7.0.0 to 7.1.0
```

## Additional Documentation

Detailed guides are in `docs/development/`:

| File                          | Content                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ |
| `architecture-conventions.md` | Feature shape, `index.ts` boundaries, aggregate doctrine, CQRS-lite, file-size budgets, TDD discipline |
| `architecture.md`             | Request flow, multi-tenancy model, audit logging patterns                                              |
| `row-level-security.md`       | PostgreSQL RLS policies, `withScope`, connection pool safety                                           |
| `coding-conventions.md`       | Style rules, service layer mechanics, Member vs UserAccount FK rule, language conventions              |
| `background-processing.md`    | BullMQ worker architecture, queue names, job data shapes                                               |
| `getting-started.md`          | Local environment setup from scratch                                                                   |
| `testing.md`                  | Unit / integration / E2E setup and conventions                                                         |
| `permissions-and-roles.md`    | Permission enum, built-in vs custom roles, effective-permission resolution                             |
| `internationalization.md`     | Paraglide setup, message keys, locale handling                                                         |
| `translation-glossary.md`     | Official EN/FR congregation vocabulary every message must use                                          |
| `notifications.md`            | Notification events, preferences, the flush (cron route /cron/process-notifications)                   |
| `meeting-attendance.md`       | Attendance counts and rights, meetings created ahead, empty meetings, programme deletion               |
| `events.md`                  | Event types, repetitions, events, schedules and their status, items, schedule templates, rights, audience and visibility |
| `data-transfer.md`            | Congregation import/export and archive format                                                          |
| `email-templates.md`          | React Email templates, per-feature colocation                                                          |
| `display-board.md`            | Board documents: kinds, sheet layouts and fit, screen views versus PDF documents, preview, accent colour |
| `command-palette.md`          | The ⌘K navigation palette: where its entries come from and how they are gated                          |
| `speaker-lists.md`            | Received speaker lists: PDF layout reader, reading from the picture (OCR), test bench and its fixtures |
| `workbook.md`                 | The midweek workbook: reading its PDF (pieces, accents, columns, weeks carried on), what is kept (unread weeks included), the proposal and its apply, testing without real workbooks |

---

**Note for AI Agents**: This file is your primary reference for understanding and contributing to this codebase. Always consult this document before making changes. When in doubt about a pattern, read an existing similar implementation before writing new code — the codebase is consistent and existing patterns are the ground truth.
