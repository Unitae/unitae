# Architecture Conventions

Structural rules for how the Unitae codebase is organized. Orthogonal to [Coding Conventions](coding-conventions.md), which covers style and service-layer mechanics; this doc covers _where files live_, _what each file is allowed to do_, and _how features interact_.

This document is **part target state, part current rule**. The migration is tracked in waves on the `refactor/architecture-conventions` branch. Sections labelled _target_ describe the destination; sections without that label apply today.

## Migration Status

| Wave | Scope                                                                                           | Status    |
| ---- | ----------------------------------------------------------------------------------------------- | --------- |
| 0    | This doc + CLAUDE.md updates                                                                    | ✅ landed |
| 1    | 4 production bug fixes (TDD-first)                                                              | ✅ landed |
| 2    | lefthook + file-size CI guard                                                                   | ✅ landed |
| 3    | Feature `index.ts` boundaries + cross-feature import lint                                       | ✅ landed |
| 4    | Split mega-files                                                                                | ✅ landed |
| 5    | Three aggregates + CQRS-lite lint enforcement                                                   | ✅ landed |
| 6    | Constants files + `any` triage + client/server barrel split                                     | ✅ landed |
| 7    | TDD rollout + coverage backfill + colocation check                                              | ✅ landed |
| 8    | Stress-case fixes (name/phone validation, anonymization gaps, timezone context, retention cron) | ✅ landed |
| 9    | Delivery-metrics script                                                                         | ✅ landed |

Update this table when a wave merges.

## Table of Contents

- [Goals](#goals)
- [Aggregate Doctrine](#aggregate-doctrine)
- [CQRS-lite: read/write split within a feature](#cqrs-lite-readwrite-split-within-a-feature)
- [Canonical Feature Shape](#canonical-feature-shape)
- [Service File Naming](#service-file-naming)
- [Feature Boundary Rule](#feature-boundary-rule)
- [File-size Budgets](#file-size-budgets)
- [TDD Discipline](#tdd-discipline)
- [Pre-commit Contract](#pre-commit-contract)
- [Constants Policy](#constants-policy)
- [Delivery Metrics](#delivery-metrics)
- [Related](#related)

## Goals

Two goals, in order:

1. **Make the codebase navigable to AI agents and new contributors.** When someone (human or LLM) asks "where is the logic for X?", the answer should come from reading one file, not from spelunking through several. Predictable structure beats clever structure.
2. **Centralize invariants so they're hard to forget.** Bugs that take the form "developer forgot to call X after Y" are eliminated by giving Y a single entry point that calls X internally.

Everything below serves one or both of these goals. When a rule does not serve either, it does not belong here.

## Aggregate Doctrine

An **aggregate** is a single file that owns all mutations to a domain entity (or cluster of entities) and enforces the entity's invariants. Outside code mutates the entity only through the aggregate's exported functions.

### What counts as an invariant

> An **invariant** is a rule whose violation produces incorrect domain state — orphaned role assignments, overlapping attributions, a member assigned a role they're not eligible for. Audit logging, structured logging, and metrics are _not_ invariants; they're cross-cutting concerns handled separately (by `audit()`, `createLogger()`, etc.) and verified by lint/tests, not by aggregates.

### When to introduce an aggregate

Introduce one when **either** is true:

- **3+ mutation entry points must coordinate an invariant.** Example: 9+ places mutate `Member` fields that must trigger `syncBuiltInRoleAssignments`; without an aggregate, every developer (and every AI agent) must remember the rule. Count distinct entry points, not lines of code.
- **The entity has an explicit state machine.** Example: `Attribution` has a lifecycle (assigned → returned → archived) with overlap rules that bridge create and update.

Do not introduce aggregates speculatively. Most CRUD entities (Board documents, Settings, Notifications) have neither property — adding an aggregate is pure ceremony.

### Aggregates vs Policies

When the rules are duplicated across multiple writers but extracting an aggregate would prematurely lock the design, extract a **policy** instead.

- An **aggregate** owns the mutation: callers invoke `memberAggregate.updateIdentity(...)`; the aggregate writes, asserts, audits.
- A **policy** owns the rule: callers still write directly (or via existing service functions) but call the `check*` functions of `event-part.policy.ts` (for example `checkParticipantsDistinct`) before the write.

> **Naming note — Programme vs Event:** the Prisma models were renamed from `ProgrammeXxx` to `EventXxx` / `TemplateXxx` (see migration `20260720350000_rename_programme_to_event`) and the code files were renamed to match (`event-parts.server.ts`, `event-templates.server.ts`, `event-part.policy.ts`, etc.). A follow-up migration `20260720500000_rename_service_role_to_service_part` then renamed `EventServiceRole` → `EventServicePart` and `TemplateServiceRole` → `TemplateServicePart` so `Role` unambiguously refers to a permission role. Callouts:
> - URL paths under `/programs/*` are preserved intentionally to keep bookmarks and calendar-feed URLs valid.
> - The NDJSON archive filenames inside data-transfer ZIPs (`programme-templates.ndjson`, `programme-part-assignments.ndjson`, `programme-service-role-assignments.ndjson`, …) are frozen for backward compatibility with older archives. `ARCHIVE_VERSION` bumped from 2.0 to 2.1 for the AuditLog `entityType` shim; the archive filenames themselves stay stable.
>
> Now, `templatePart` refers to the part slot defined on a template, `eventPart` refers to the concrete part row on a materialised event, and `templateServicePart` / `eventServicePart` are their service-slot counterparts.

Promote a policy to an aggregate when a third writer appears or when the rule set grows beyond pure assertions.

### Current aggregates and policies

| Name               | Kind      | Location                                                        | Reason                                                                                                                                                                                                                                                                                               |
| ------------------ | --------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Member`           | aggregate | `app/features/publishers/server/member.aggregate.ts`            | 12 mutation sites route through it so `syncBuiltInRoleAssignments` fires after every identity-flag change                                                                                                                                                                                            |
| `Attribution`      | aggregate | `app/features/territories/server/attribution.aggregate.ts`      | State machine (assigned → returned → archived) + layer-aware overlap invariant (one active per publisher × territory time-window, scoped regular vs campaign) + campaign-mode and occupied-territory guards; pause/resume and the bulk campaign transitions live in `attribution-pause.aggregate.ts` |
| `Campaign`         | aggregate | `app/features/territories/server/campaign.aggregate.ts`         | CRUD + one-active window-overlap invariant + lifecycle stamps (`activatedAt`/`endedAt`) + delete guards (active, referenced by history); cross-aggregate start/end/scope transitions orchestrated by `campaign-lifecycle.workflow.ts`                                                                |
| `PioneerEnrolment` | aggregate | `app/features/publishers/server/pioneer-enrolment.aggregate.ts` | Open → close lifecycle + non-overlap invariant (no two of a member's stints share a month) + end-bounds-paired invariant                                                                                                                                                                             |
| `EventPart` | policy | `app/features/events/server/event-part.policy.ts` | Assignment rules for items (meeting parts and duties): distinct assignee and assistant, external speaker not archived, eligibility for the speaker, reader and servant roles, and the day-off messages; shared by `assignPart` and `assignServicePart` |

**`PioneerEnrolment` ↔ `Member.type` sync.** `Member.type` stays the synced cache that drives `syncBuiltInRoleAssignments`; the enrolment **workflow** (`pioneer-enrolment.workflow.ts`), not the aggregate, keeps it in step — keyed on the stint's _shape_, not its type. Opening an **ongoing** stint (permanent / special / missionary / permanent auxiliary) sets `Member.type`; closing or removing the last ongoing stint reverts it to `Normal`. A **single-month** (monthly) auxiliary enrolment deliberately leaves `Member.type = Normal` — a one-month sign-up must not flip the standing type, and its status is read from the enrolment record, never from `Member.type`.

### Aggregate contract

Aggregate files (`*.aggregate.ts`) follow this contract:

1. **Export only mutation functions.** Each takes `(db: TransactionClient, ...domainParams, actorId: number)` and returns the affected entity (or `null` for not-found, per the existing service-layer convention).
2. **Reads inside aggregates** are classified into three categories:
   - **Precondition lookups** — fetching the entity to mutate, or checking related state before the write. Allowed without naming convention.
   - **Invariant assertions** — pure-function checks that throw on violation. Prefixed `_assert*` (private convention) and called from the mutation function before the write.
   - **UI / report queries** — listing, paginating, projecting for the UI. **Forbidden in aggregates.** Move to the query side (`*.queries.ts` or unsuffixed `<feature>.server.ts`).
3. **Side effects after the write**: call `audit()` (fire-and-forget) or `auditInTransaction(tx, ...)` if the audit must be atomic with the write (see [Transaction boundaries](#transaction-boundaries)).
4. **Direct `db.<model>.create/update/updateMany/delete/deleteMany/upsert`** on the aggregate's primary model is forbidden outside the aggregate file. Enforced by `pnpm test:aggregate-boundaries` (see [Lint enforcement](#lint-enforcement)).

### Cross-aggregate workflows

When a single user action mutates more than one aggregate (e.g., anonymising a member also returns their open territories), the orchestration lives in a `*.workflow.ts` file in the calling feature:

```typescript
// app/features/settings/server/anonymize-member.workflow.ts
export async function anonymizeMemberWorkflow(db, memberId, congregationId, actorId) {
  await attributionAggregate.markReturnedForPublisher(db, memberId, new Date(), congregationId, actorId)
  await memberAggregate.anonymize(db, memberId, congregationId, actorId)
  await removeOurSpeakerEntry(db, congregationId, memberId)
}
```

Workflows:
- May import other features' aggregates **via the feature `index.ts`** (which re-exports the aggregate's public mutation functions).
- Run inside a single `withScope` transaction opened by the route, so partial failure rolls back both aggregates' writes.
- Should not contain business logic of their own — pure orchestration. If a workflow grows logic, promote it into one of the aggregates.

### Transaction boundaries

- `withScope(congregationId, fn)` opens one Postgres transaction and sets `app.congregation_id` for RLS. All `db.*` calls inside `fn` share that transaction.
- A page that has a person's work to keep passes `lockTimeoutMs`: past that wait for another transaction (an import), `withScope` undoes everything and throws `LockTimeoutError`, which the page answers as data. Jobs leave it out and wait.
- Multiple aggregate calls inside one `withScope` block share the transaction. Partial failure rolls back all writes.
- `audit()` is fire-and-forget and writes outside the caller's transaction — fine when the audit is informational. Use `auditInTransaction(tx, entry)` when the audit must succeed or fail atomically with the mutation (e.g., legally-required deletion records).
- Aggregates **accept** a transaction client; they do not open their own. The caller (route, workflow, or job handler) owns the transaction boundary via `withScopeFromContext` / `withScope`.

### How to introduce a new aggregate

1. Create `app/features/<feature>/server/<entity>.aggregate.ts`.
2. Move every existing `db.<entity>.create/update/updateMany/delete/deleteMany/upsert` call into named exports on the aggregate. Each function takes `(db, ...domainParams, actorId)`, performs the write, calls `audit()`.
3. Extract invariant checks into private `_assert*` helpers. Call them from the mutation functions before the write.
4. Add `*.aggregate.integration.test.ts` covering: every happy-path mutation, every invariant violation (assert the aggregate throws), every audit call (assert via fixture inspection).
5. Add the model to `AGGREGATE_MODELS` in `scripts/check-aggregate-boundaries.ts` so direct `db.<model>.create/update/…` outside the aggregate is blocked.
6. Update the [Current aggregates](#current-aggregates-and-policies) table in this doc, the call sites at consumer routes/jobs, and the relevant feature's `index.ts` re-exports.

### Aggregate testing

Pure rules (overlaps, paired bounds) get unit tests; anything that writes gets an integration test:

```typescript
// attribution.aggregate.test.ts  (unit, fast — covers invariant logic)
it('treats intervals that share exactly one day as overlapping', () => {
  expect(
    attributionsOverlap(
      { startDate: d('2026-01-01'), endDate: d('2026-06-01') },
      { startDate: d('2026-06-01'), endDate: d('2026-09-01') },
    ),
  ).toBe(true)
})

// member.aggregate.integration.test.ts  (slow — covers the role sync, shortened)
it('setLifecycle(left) stamps leftAt and drops built-in role assignments', async () => {
  // `member` was created as a servant, so it holds built-in roles.
  await withScope(congId, tx => memberAggregate.setLifecycle(tx, member.id, congId, 1, 'left'))

  const after = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
  expect(after.leftAt).not.toBeNull()
  expect(await testDb.memberRoleAssignment.count({ where: { memberId: member.id } })).toBe(0)
})
```

Aim for 100% branch coverage on `_assert*` helpers. Mutation happy paths can rely on integration tests.

### Error messages

Invariant violations throw `AppError` subclasses from `app/shared/errors/`:

- **Internal message in English** (the `Error.message`) — for logs, stack traces, and developer tooling.
- **User-facing translation in French** happens at the route boundary, via the existing flash-message + Paraglide flow.

```typescript
// In the aggregate:
throw new ConflictError('attribution_overlap', { buildingId, publisherId })

// In the route:
catch (err) {
  if (err instanceof ConflictError && err.code === 'attribution_overlap') {
    return session.flash('error', m.territories_attribution_overlap_error())
  }
  throw err
}
```

### Allowed bypass: import orchestrators

`import-*.server.ts` files (e.g., `import-user-accounts.server.ts`) bulk-load data from archive files. They may call `db.<model>.create` directly because they replay an external source of truth, not user actions, and they call `syncBuiltInRoleAssignments` in a single post-import pass. These files are on the `check-aggregate-boundaries.ts` allowlist.

## CQRS-lite: read/write split within a feature

Within each feature, **writes go through `*.aggregate.ts` files; reads go through `*.queries.ts` (or unsuffixed `<feature>.server.ts`) files**. Both share the same Postgres database — no separate datastore, no event bus, no eventual consistency.

| File suffix                                             | Allowed                                                                                                                     | Forbidden                                                                       |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `*.aggregate.ts`                                        | mutations on the primary model; precondition lookups; `_assert*` invariant helpers; `audit()`; `syncBuiltInRoleAssignments` | UI / report queries (`findMany`, paginated lists, joined projections for views) |
| `*.queries.ts`, `*.policy.ts`, or `{feature}.server.ts` | all read operations; pagination; aggregation; joins for UI                                                                  | `create`, `update`, `updateMany`, `delete`, `deleteMany`, `upsert`              |
| Other `*.server.ts` (single-purpose)                    | one of the above sets, picked by the file's purpose                                                                         | the other set                                                                   |

This gives the navigability benefit of CQRS — a contributor or AI agent knows from the file name whether they're looking at a mutation or a query — without the synchronization cost of full CQRS.

### What this is not

- **Not full CQRS.** No separate read database. No event bus. No projection lag. A query reads the row right after the aggregate wrote it.
- **Not Event Sourcing.** Current state is the source of truth. `AuditLog` is a side-record, not a replay log.
- **Not a hard constraint on read shape.** Queries can be as ad-hoc as the UI needs — sorting, filtering, joining, paginating. The constraint is _what they don't do_ (mutate).

### Migration of existing files

Grab-bag files (`publishers.server.ts`, `attributions.server.ts`, `buildings.server.ts`, `groups.server.ts`) are predominantly read-side and stay as the feature's query surface. Write functions on `Member` and `Attribution` have migrated to their aggregates; any future aggregate promotion follows the same pattern.

### Lint enforcement

`scripts/check-aggregate-boundaries.ts` (run via `pnpm test:aggregate-boundaries` — wired into `pre-push` and the CI `lint` job) enforces:

- **Writes**: `db.<aggregate-model>.create|update|updateMany|delete|deleteMany|upsert` is forbidden outside `*.aggregate.ts` files. Allowlisted: `import-*.server.ts` orchestrators, `*.test.*` files, and the `app/tests/` infrastructure directory.
- **UI-shape reads**: `findMany|count|aggregate` inside `*.aggregate.ts` is forbidden unless the enclosing function is prefixed `_assert*` (invariant check) OR the call is preceded by `// aggregate-boundaries-allow: <reason>` (documented precondition lookup).
- `findFirst` and `findUnique` are always allowed — single-row shapes are precondition lookups by design.

Why a custom script and not a Biome rule: Biome doesn't support user-defined custom rules today, and ESLint AST selectors are fragile for this shape. The script mirrors `check-file-sizes.ts` in shape + UX.

## Canonical Feature Shape

Each feature under `app/features/{name}/` has the following layout. `routes/` exists in every feature; `index.ts` and `schemas/` exist only where present (`congregation`, `dashboard` and `display-board` have no `index.ts`; `dashboard`, `demo` and `help` have no `schemas/`); the other subfolders are optional and exist only when the feature needs them.

```
app/features/{name}/
├── index.ts                         # Where present (target). Public boundary — re-exports.
├── routes/                          # Required. Route loaders, actions, components.
├── schemas/                         # Where present. Conform + Zod form validation.
├── server/                          # Optional. Service functions, aggregates, queries, workflows.
├── ui/                              # Optional. Feature-specific React components.
├── model/                           # Optional. TypeScript type definitions shared with client.
├── jobs/                            # Optional. BullMQ background-job handlers.
└── emails/                          # Optional. React Email templates.
```

A feature with no business logic (e.g., `congregation/`) may omit `server/`. A feature with no UI of its own may omit `ui/`. Do not create empty folders.

**No other top-level subfolders.** Don't add `helpers/`, `lib/`, `utils/` inside a feature — those names attract grab-bag files. Cross-cutting utilities go in `app/shared/`. Feature-internal pure-function helpers used by multiple files in `server/` may live as `<helper>.ts` (no `.server.ts` suffix needed for pure helpers) directly inside `server/`.

## Service File Naming

Service functions live in `app/features/{name}/server/`. File names follow one of two patterns:

**Verb-noun per file (preferred for new code)**

One service function per file, named for the action it performs:

```
server/
├── create-member.server.ts
├── update-member.server.ts
├── link-account-to-member.server.ts
└── evaluate-inactive-status.server.ts
```

The verb-noun pattern makes service functions discoverable by file name alone. An agent asked "where is the code that links a user account to a member?" finds `link-account-to-member.server.ts` without reading any contents.

Aggregate-owned mutations (see [CQRS-lite split](#cqrs-lite-readwrite-split-within-a-feature)) live inside `<entity>.aggregate.ts` — one file per aggregate, action verbs as exported functions (`setLifecycle`, `updateIdentity`). The verb-noun-per-file rule doesn't apply _inside_ the aggregate; the file itself is the unit.

**Grab-bag (grandfathered, not for new files)**

Existing files like `publishers.server.ts`, `groups.server.ts`, `buildings.server.ts`, `attributions.server.ts` bundle multiple related functions in one file. These remain; rewriting them has no payoff. **No new grab-bag files.** Add new functions to the verb-noun pattern instead.

Under the [CQRS-lite split](#cqrs-lite-readwrite-split-within-a-feature), the grab-bag file becomes the feature's read-side surface; write functions move to the corresponding aggregate.

## Feature Boundary Rule

Features may only import each other through their top-level barrels. Deep imports into another feature's `server/`, `ui/`, or `model/` are forbidden.

Each feature has **two barrels**, split by graph:

- `index.ts` — client-safe: types, UI components, model helpers, schemas, email templates. Reachable from client route bundles.
- `index.server.ts` — server-only: service functions, aggregates, policies, queries, workflows. Reachable only from server code and from route loaders/actions.

A feature with only server exports may leave `index.ts` empty (with `export {}`). A feature with only client-safe exports may omit `index.server.ts`.

```typescript
// Allowed — client-safe barrel
import { EventTemplateKey, dayLabel } from '~/features/events'

// Allowed — server-only barrel (called from a route loader or another .server file)
import { getTemplates, seedDefaultTemplates } from '~/features/events/index.server'

// Forbidden — fails `pnpm test:boundaries`
import { getTemplates } from '~/features/events/server/event-templates.server'
```

### Why the split?

React Router's `dot-server` bundler plugin fails on any client-reachable import graph that transitively touches a `*.server.ts` module. A plain `index.ts` re-exporting server code leaks that chain into the client bundle. The split gives us two graph-scoped entries — client bundles walk `index.ts`, server code walks `index.server.ts`, and neither reaches into the other's modules.

`pnpm test:server-barrel-exports` (Wave 6, wired into CI + `pre-push`) fails when an `index.ts` re-exports a `*.server` / `*.aggregate` / `*.workflow` / `*.queries` / `*.policy` module.

### Barrel re-export shape

- **Named re-exports only**: `export { fn, type Foo } from './server/foo.server'`. No `export *`.
- **Type re-exports use `export type`** (avoids accidental value-side coupling).
- **Job handlers are not re-exported** — workers import them directly from `app/workers/worker.server.ts`.
- The barrels are the **only** places that mention another feature's internal paths to outsiders.

### Consumer patterns

- **Server file (`*.server.ts` / `*.aggregate.ts` / etc.)** — imports from either barrel. Code the background worker reaches is the exception: the worker runs without Vite and loads everything a barrel exports, so a barrel that brings a Vite-only import (`?url`, a stylesheet, `import.meta.glob`) stops it at start. `territories/index.ts` does, through its maps. Take the value from `index.server.ts`, or use `import type`. `app/workers/worker-imports.test.ts` checks it.
- **Client component / hook (`ui/*.tsx`, plain `*.ts`)** — imports only from `index.ts`.
- **Route file (`routes/*.tsx`)** — imports client-safe things from `index.ts` and server functions from `index.server.ts` on separate import lines; React Router auto-splits the loader/action graph from the component graph.

### Aggregator exemption

`app/features/dashboard/` aggregates data across territories, events, board, and publishers for the homepage. It is allowed to deep-import from other features, but the exemption is encoded in the lint rule's allowlist (Wave 3), not in a code comment. Adding a new exemption requires a doc PR + lint config change — there is no informal escape hatch.

## File-size Budgets

Files have soft (CI warning) and hard (CI failure) line limits.

| File pattern                                                   | Soft      | Hard      |
| -------------------------------------------------------------- | --------- | --------- |
| `*.server.ts(x)`, `*.aggregate.ts`, `*.queries.ts`, `*.policy.ts`, `*.workflow.ts` | 200 lines | 350 lines |
| Other `*.ts(x)` in a `server/` or `jobs/` folder                | 200 lines | 350 lines |
| Route `*.tsx` (in `app/features/*/routes/`)                    | 150 lines | 300 lines |
| Component `*.tsx` (in `ui/` or `shared/ui/`)                   | 200 lines | 400 lines |
| Feature model `*.ts` (in `model/`)                              | 200 lines | 400 lines |
| `*.test.ts`, `*.integration.test.ts`, `*.spec.ts`              | exempt    | exempt    |
| Generated code (`app/database/generated/`)                     | exempt    | exempt    |
| Migration SQL                                                  | exempt    | exempt    |

The budget exists to enforce a principle: a service file should hold one concept; a route file should orchestrate, not implement; a component file should render one piece of UI. When a file approaches the hard limit, the right answer is almost always to split it into smaller files with clear responsibilities — not to compress the existing code.

### Grandfathering

Files exceeding the hard limit when Wave 2 lands are auto-added to `scripts/check-file-sizes.ts`'s `EXEMPT_FILES` array with the commit SHA recorded. The exemption is removed when the file is split (Wave 4 covers the largest ones). **New files have no grandfathering.**

### Explicit overrides

If a file genuinely cannot be split (rare — usually a generated config or a large constants table), add an entry to `EXEMPT_FILES` with a one-line justification. New exemptions require reviewer approval.

## TDD Discipline

Test-Driven Development applies to **two situations**, not the whole codebase:

### Required

- **New service functions** (in `app/features/*/server/`) — write the test first. The test describes the contract (inputs, outputs, errors thrown). Implementing to a written test forces a small, well-defined surface.
- **Bug regressions** — when fixing any bug, write a failing test reproducing the bug _before_ writing the fix. The test stays as a regression guard.

### Encouraged

- **Aggregate invariant tests** — every invariant has a test that tries to violate it and asserts the aggregate throws. Aim for 100% branch coverage of `_assert*` helpers.

### Not required

- Route components, glue code, layout shells, migrations, scripts.

### Test style

Black-box: assert on what a function returns or throws. Don't assert on internal call counts unless that delegation _is_ the contract (e.g., "ensures `congregationId` is passed to the DB query"). See [Coding Conventions › Testing](coding-conventions.md#testing). For aggregate test examples, see [Aggregate Doctrine › Aggregate testing](#aggregate-testing).

### Enforcement (Wave 7)

Two independent guards run in CI + `lefthook pre-push`:

- **Colocation check** — `pnpm test:service-test-coverage` (`scripts/check-service-test-coverage.ts`). Fails when a service file (`*.server.ts` / `*.aggregate.ts` / `*.workflow.ts` / `*.queries.ts` / `*.policy.ts`) under `app/features/` has no adjacent `*.test.ts` or `*.integration.test.ts`. New files added after Wave 7 do **not** get grandfathered — either add a test or add the path to `EXEMPT_FILES` with a one-line justification.
- **Coverage threshold** — `pnpm test:unit:coverage` (Vitest v8 coverage). Configured in `vitest.config.ts` under `coverage.thresholds`. The threshold is set below the Wave 7 baseline (55% lines/branches/statements, 60% functions) so backfill work can land safely; future waves may ratchet it upward.

Colocation catches "no test at all"; the threshold catches "weak test that exercises only 20% of the file". Two guards, independent signal.

### For AI-agent contributors

The rules above are unchanged from the human contract. They are written down here explicitly so agents don't optimise past the fail-observation step:

- When you add a new service function under `app/features/*/server/`, **write the test first**. Run it. Watch it fail (module not found, missing export, or wrong return). _Then_ write the implementation. Never author test + code in the same file save.
- When you fix a bug, **write a failing test that reproduces the bug first**. Run it. Watch it fail with the observable symptom. _Then_ fix the source. The test stays as a regression guard.
- Neither step ("write test", "watch fail") is optional. Skipping the fail-observation makes the test worthless as a change signal.
- If the TDD rules don't apply (route glue, migration, script, one-line constant), say so in the PR body when creating the file. Don't add it to `EXEMPT_FILES` without a written justification adjacent to the entry.

## Pre-commit Contract

The git hooks are defined in [`lefthook.yml`](../../lefthook.yml) at the app root; that file is the source of truth, so read it rather than a copy here. Both stages run their commands in parallel:

- **pre-commit** — `lint` runs `biome check` on the staged `*.{ts,tsx,js,jsx,json}` files; `unit-tests` runs `pnpm test:unit --changed` when `*.{ts,tsx}` files are staged.
- **pre-push** — `typecheck`, `file-sizes`, `boundaries`, `aggregate-boundaries`, `tenant-scoping`, `permission-coverage`, `action-permissions`, `server-barrel-exports` and `service-test-coverage`.

The split is deliberate: **pre-commit must be fast** so developers don't reach for `--no-verify` reflexively. Linting staged files and running tests for changed modules typically completes in seconds. **Pre-push runs the repository-wide checks** (full typecheck and the guards listed above) before they hit CI, without gating every save-and-commit cycle.

Bypassing with `--no-verify` is allowed only when the hook itself is broken; CI gates the merge regardless of bypass.

## Constants Policy

Magic numbers in business logic are extracted to `app/shared/constants/` when:

- The same value is used in **2+ places**, OR
- The value's meaning is **non-obvious from context** (e.g., `10_000` for a queue delay vs `10` for a `take()` limit)

Single-use, self-evident numbers (`take(10)`, `splice(0, 1)`) stay inline.

```
app/shared/constants/
├── queue-delays.ts      # EMAIL_QUEUE_ATTEMPTS = 3, THUMBNAIL_QUEUE_BACKOFF_MS = 5_000
├── pagination.ts        # DASHBOARD_RECENT_ITEMS_LIMIT = 5, RECENT_ATTRIBUTIONS_LIMIT = 5
└── limits.ts            # DEFAULT_RETENTION_MONTHS = 6, RETENTION_CRON_HOUR_UTC = 3, IMPORT_TX_TIMEOUT_MS
```

### Not constants

Variant strings constrained by TypeScript literal types (`'asc' | 'desc'`, `'ghost' | 'outline'`) don't need enums. The type system prevents typos; the string is self-documenting. Don't enum-ify for the sake of it.

### Generated / external constants

Payment-provider price IDs, storage bucket names, env var keys — these belong with the code that uses them, not in `shared/constants/`. The folder is for domain constants only.

## Delivery Metrics

A weekly script (`scripts/dora-metrics.ts`) computes proxies for software-delivery performance from git history and Conventional Commits.

### Running it

```bash
pnpm test:dora-metrics                       # previous ISO week, writes reports/dora/<YYYY-Www>.md
pnpm test:dora-metrics -- --week=2026-W28    # a specific week
pnpm test:dora-metrics -- --json             # JSON to stdout instead of writing a file
```

Requires `git` and `gh auth login` for the current repo. Output lands in `reports/dora/` (gitignored). The current week is usually still in flight, so the default target is the ISO week ending BEFORE `now`.

> **Disclaimer**: these are _proxies_, not the canonical [DORA metrics](https://dora.dev). True Change Failure Rate and MTTR require production-incident tracking that we don't have yet. The proxies are useful for spotting trends; don't read them as absolute industry benchmarks.

| Proxy                     | Definition                                                                                   | Caveat                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **Deploy frequency**      | Count of pushes to `main` per week                                                           | Each push deploys per the CD workflow, so this is real deploy frequency                                                                    |
| **Lead time for changes** | Median of (PR merge timestamp − first commit timestamp) per week                             | Underestimates lead time when commits sit unmerged for a long time without surfacing as PRs                                                |
| **Fix-to-feat ratio**     | Count of `fix:` commits / count of `feat:` commits in the window                             | A proxy for CFR. Not the same — most `fix:` commits patch bugs introduced long before any recent `feat:` deploy. Use trends, not absolutes |
| **Hotfix turnaround**     | Median time between a `feat:` and the first `fix:` referencing it (via issue or commit body) | Proxy for MTTR. Only catches fixes that explicitly reference the feature; silent regressions are invisible                                 |

### Ownership and response

- **Owner**: tech lead reviews weekly during sprint review.
- **Output**: `reports/dora/<YYYY-WW>.md` (gitignored — local artifact, summarized to the team channel manually).
- **Response threshold**: if any metric crosses 2× the trailing 4-week median, raise it as a retro item.

If incident tracking lands later, replace the proxies with real CFR and MTTR. Until then, these are decoration-resistant only when used as trend indicators.

## Related

- [Coding Conventions](coding-conventions.md) — style, service-layer mechanics, FK rules
- [Architecture](architecture.md) — request flow, multi-tenancy, RLS, audit logging
- [Testing](testing.md) — test setup, mocking, integration patterns
- [Permissions and Roles](permissions-and-roles.md) — `Permission` enum, built-in vs custom roles
