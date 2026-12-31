# Testing

## Test Types

Unitae uses three layers of tests, each with its own configuration and runner.

| Type        | Runner     | Config                                   | File pattern              | Command                 |
| ----------- | ---------- | ---------------------------------------- | ------------------------- | ----------------------- |
| Unit        | Vitest     | `vitest.config.ts`                       | `*.test.ts` (co-located)  | `pnpm test:unit`        |
| Integration | Vitest     | `app/tests/vitest.config.integration.ts` | `*.integration.test.ts`   | `pnpm test:integration` |
| E2E         | Playwright | `app/tests/playwright.config.ts`         | `app/tests/e2e/*.spec.ts` | `pnpm test:e2e`         |
| Boundaries  | ESLint     | `eslint.config.js`                       | —                         | `pnpm test:boundaries`  |

## Commands

```bash
pnpm test:unit              # Run unit tests once
pnpm test:unit:watch        # Watch mode
pnpm test:unit:coverage     # With v8 coverage report (server, aggregate, workflow, queries and policy files)
pnpm test:integration       # Integration tests (requires running PostgreSQL)
pnpm test:e2e               # Playwright headless
pnpm test:e2e:headed        # Playwright with visible browser
pnpm test:boundaries        # Cross-feature import rule checks
pnpm test:lint              # Biome check (formatting, lint, imports)
pnpm test:typecheck         # react-router typegen + tsc
```

## Unit Tests

Unit tests are co-located next to their source files (e.g., `find-help-article.server.ts` → `find-help-article.server.test.ts`).

### Configuration

- Environment: `node` (no DOM)
- Path alias: `~` → `./app`
- Excludes `*.integration.test.ts` files
- `~/i18n/paraglide/*` resolves to a test-only compile of the catalogue (one module per language, in `.cache/paraglide-test`). `app/tests/i18n-test-catalogue.ts` regenerates it before every run, so it cannot go stale; production, dev and build keep the per-message layout
- Coverage targets the `*.server.ts`, `*.aggregate.ts`, `*.workflow.ts`, `*.queries.ts` and `*.policy.ts` files, excluding `app/database/**`, routes, barrels (`index.server.ts`), `app/features/**/jobs/**` and `app/workers/**`

### Patterns

**Mocking dependencies:**

```typescript
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Account-bound services (auth, tokens, audit) mock `userAccount`.
vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: { userAccount: { findUnique: vi.fn(), update: vi.fn() } },
}))

// Member-bound services (publishers, attributions, activities, programme
// assignments) mock `member` instead.
vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: { member: { findMany: vi.fn() } },
}))

vi.mock('~/shared/auth/crypto.server', () => ({
  hashPassword: vi.fn(),
  verifyPassword: vi.fn(),
}))
```

**Black-box assertions** — assert on observable outcomes (return values, thrown errors), not spy call counts:

```typescript
it('should throw NotFoundError when user does not exist', async () => {
  vi.mocked(db.userAccount.findUnique).mockResolvedValue(null)
  await expect(changePassword(params)).rejects.toThrow(NotFoundError)
})
```

**Mocking Paraglide messages:**

```typescript
vi.mock('~/i18n/paraglide/messages', () => ({
  dashboard_urgent_territory_overdue: ({ number }: { number: string }) => `Territory ${number} — overdue`,
}))
```

**Testing client hooks** — Vitest runs in `node` environment. Mock `react` and `react-router` entirely. Shim `globalThis.window` for browser APIs. Suppress `biome-ignore lint/correctness/useHookAtTopLevel` in test helpers.

### Reset mocks between tests

```typescript
beforeEach(() => {
  vi.resetAllMocks()
})
```

## Integration Tests

Integration tests run against a real PostgreSQL database. They use a separate Vitest config with a 30-second timeout.

### Prerequisites

PostgreSQL must be running (start with `docker compose -f docker/docker-compose.dev.yml up -d`).

### Configuration

- Config: `app/tests/vitest.config.integration.ts`
- Same Paraglide test catalogue alias and regeneration as the unit config
- File pattern: `*.integration.test.ts`
- Path alias: `~` → `./app`
- Extended timeout: 30s

### The database these run against

Integration tests write into — and in places truncate — the database they are pointed at, so the
suite refuses to start unless **every** URL it can reach names a disposable test database. The
check lives in `app/tests/assert-test-database.ts` and runs from `setupFiles`.

Both variables are checked, and they must name the same database:

| Variable         | Used by                                                 | Why it is checked                               |
| ---------------- | ------------------------------------------------------- | ----------------------------------------------- |
| `DB_URL`         | migration suites (a migration runs as the schema owner) | the obvious one                                 |
| `DB_RUNTIME_URL` | everything else, via `DB_RUNTIME_URL ?? DB_URL`         | RLS is only exercised as the non-superuser role |

`DB_RUNTIME_URL` is the one that bites. It is often exported from a shell profile and left
pointing at the development database, so `DB_URL=…/unitae_test pnpm test:integration` looks safe
while nearly every write still lands in development. That is how a working database ends up full
of `Roles Other 1788220863373` fixtures, which then surface in the app itself because
single-tenant mode assumes exactly one congregation row.

A database name qualifies when it carries a `test` token delimited by start, end, `_` or `-`, so
`unitae_test` and `my-test-db` pass while `latest` and `unitae_dev` do not. CI already uses
`unitae_test`, so nothing changes there.

Setting one up locally, mirroring what CI does:

```bash
createdb unitae_test    # or: docker exec <postgres> psql -U unitae -d postgres -c 'CREATE DATABASE unitae_test'
export DB_URL="postgresql://unitae:unitae@localhost:5432/unitae_test"
export DB_RUNTIME_URL="postgresql://unitae_app:<password>@localhost:5432/unitae_test"
pnpm prisma migrate deploy && pnpm prisma db seed
pnpm test:integration
```

Omitting `DB_RUNTIME_URL` entirely is allowed — the suite then connects as the superuser — but the
RLS suites fail, because row-level security does not apply to the table owner.

### Patterns

Integration tests use real Prisma queries with RLS scoping:

```typescript
import { PrismaClient } from '~/database/generated/client'

const db = new PrismaClient()

beforeAll(async () => {
  // Create test data
})

afterAll(async () => {
  // Clean up test data
  await db.$disconnect()
})

it('should return scoped results', async () => {
  const result = await db.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${congregationId}'`)
    return someFunctionUnderTest(tx)
  })
  expect(result).toEqual(...)
})
```

## E2E Tests

End-to-end tests use Playwright with Chromium.

### Configuration

- Config: `app/tests/playwright.config.ts`
- Test directory: `app/tests/e2e/`
- Base URL: `http://localhost:5173` (or `E2E_BASE_URL` env var)
- Retries: 1 in CI, 0 locally
- Trace: on first retry
- Starts `pnpm start:dev` (`pnpm start` in CI) unless a server is already running

### Helpers

Shared helpers live in `app/tests/e2e/helpers/`:

```typescript
// auth.ts — reusable login helper
import { login } from './helpers/auth'

test('should display dashboard', async ({ page }) => {
  await login(page, 'admin@test.com', 'password')
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible()
})
```

## Checks on every pull request

Besides the tests, a pull request must pass these checks. All run locally with the same command.

| Command | Refuses |
| --- | --- |
| `pnpm test:lint` | Formatting, lint and import order (`biome check`) |
| `pnpm test:typecheck` | Type errors, after generating the route types |
| `pnpm test:boundaries` | A feature importing another feature's internals instead of its `index` files (ESLint, `eslint-plugin-boundaries`) |
| `pnpm test:aggregate-boundaries` | A write to an aggregate's model outside its `*.aggregate.ts` file, or a list read inside one |
| `pnpm test:tenant-scoping` | A query that finds or changes a row by its `id` alone, without `congregationId` |
| `pnpm test:permission-coverage` | A permission that nothing enforces, or that has no description |
| `pnpm test:action-permissions` | A route action that enforces no permission. The actions open on purpose are listed in the script, with the reason |
| `pnpm test:server-barrel-exports` | A feature's `index.ts` exporting server code |
| `pnpm test:service-test-coverage` | A service file without a test beside it |
| `pnpm test:file-sizes` | A file over its size limit |
| `pnpm test:schema-drift` | Migrations that do not lead to `schema.prisma`. Needs `DB_URL`, on a database with every migration applied |
| `pnpm audit --audit-level=high` | A dependency with a known high-severity vulnerability. A second step reviews the dependencies the pull request changes |

The Git hooks run most of them earlier: linting and the tests of the changed files at commit, the type check and the code checks at push. `lefthook.yml` has the exact list.

### What runs in CI

`.github/workflows/continuous-integration.yml` runs the checks above, then the unit tests (3 shards, with the coverage thresholds checked on the merged report), the integration tests (4 shards), the build and the E2E tests. A pull request that only touches `docs/` and the Markdown files at the root skips the tests, the build and the E2E tests. The help articles in `app/` count as code.

## Related

- [Coding Conventions](coding-conventions.md) — Code style and patterns
- [Architecture](architecture.md) — System design context
