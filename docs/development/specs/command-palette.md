# Spec: Command Palette (Cmd+K) — navigation, search & actions

**Status:** Draft — design agreed + revised after expert review and again against the 2026-12 codebase; not yet implemented
**Author:** Nathanaël Cherrier
**Feature area:** `shared/ui` (palette UI, registry, recents) + new `features/command-palette` (search endpoint) + per-feature search query fns
**Related:** [Permissions & Roles](../permissions-and-roles.md), [Events](../events.md), [Architecture Conventions](../architecture-conventions.md), [Row-Level Security](../row-level-security.md), [Testing](../testing.md), [Internationalization](../internationalization.md)

> This is a proposal, not documentation of current behavior. Once built, the steady-state behavior
> should be folded into the relevant `docs/` pages and this file archived.

> **Revision note (earlier).** This spec was reviewed through three lenses (UX, UI, engineering). Those findings
> corrected reuse errors and hardened the interaction/state design (identity-based selection under async
> streaming, a full state matrix incl. an error state, query-dependent ordering, ARIA combobox semantics,
> hover-vs-keyboard decoupling). Three product forks were decided by the author and are **kept**: **keep the
> hand-rolled palette + add full ARIA** (no `cmdk` dependency); **contextual actions = in-row icon buttons**;
> **recent items ship in v1**.

> **Revision 2026-12.** Every factual claim re-checked against `main` at `d9c7c9c5`. What changed:
> - The permission names in the old gating map (`TerritoriesViewer`, `ProspectionViewer`, `PublisherViewer`,
>   `ProgramViewer`, `BoardViewer`, `Admin`, `canManageSettings`) do not exist. Gating is by the real
>   `Permission` members (§5.2, §6) and by the events' audience rule `seenBy` (§6).
> - The navigation is no longer a flat list: it is built from the sidebar's own catalogue
>   (`navigation-config.ts`) and the settings catalogue (`settings-sections.ts`). §5.1 reuses them instead of
>   mirroring guards.
> - Territory search can match the **holder's name**; that is gated by `CanViewTerritoryAttributions` (§5.2).
> - `event-filters.server.ts` and `getPublishersWithGroup` no longer exist; the event list is windowed by
>   `listWindow` and the publisher list by `publisherListWhere` (§4).
> - Documents live in **two** models (`BoardDocument` and `BoardDynamicDocumentSettings`); both are searched (§7).
> - The theme hook `use-theme.ts` already exists; there is no `ThemeToggle.tsx` (§5.1, §8).
> - Events are opened through `seesEvent`, not `CanViewPrograms`; the palette's event gate follows it (§6).
> - The palette file is 180 lines, not 267; the budget is 200 soft / 400 hard (§4).
> - Locales are `en`, `fr` and `pt-PT`; the palette needs keys in all three, and a help article (§8, §11).
> - Items marked **(proposal)** are suggestions for the author, not decisions.

## 1. Problem

The Cmd+K palette (`app/shared/ui/CommandPalette.tsx`) today is a hand-rolled dialog that only does
**top-level page navigation**. Its `getNavigationItems(permissions)` builds a permission-gated list of
pages (about 35 at full rights, see §4); the input filters it with `label.includes()`. It cannot answer the
question a user actually has when they hit ⌘K:

> "Take me to _territory 12_ / _this publisher_ / _that building_ / _this event_ — or just let me
> _create_ one — without clicking through the nav."

It has **no search** (can't find a specific entity), **no depth** beyond the sidebar's own items (it does list
the parts of Réglages, but not their sub-pages), and **no actions** (can't create or log out). For a
congregation with hundreds of territories/publishers, navigating the nav tree by hand is the only option.

## 2. Goals / Non-goals

**Goals**

- Turn ⌘K into a real command palette with three capabilities, **all strictly role-gated**:
  **navigation** (top-level _and_ deep links), **search** (live, server-side, across territories, my
  attributions, publishers, buildings, events, documents), and **actions** (quick-create, session/UI,
  contextual on a found entity).
- **Role gating is the hard invariant:** a user without a module's permission must never see its
  pages, its search results, or its actions — anywhere in the palette. A reader the event audience excludes must
  not see that event either.
- Be fast (debounced, cancellable), legible (grouped, keyboard-first), and **accessible** (proper
  combobox/listbox ARIA — the current palette has none).
- Usable on a phone: the mobile header and the sidebar both open the same palette through a search button
  (`AppLayout.tsx:75`, `:82`).

**Non-goals**

- **Inline entity mutations** from the palette (e.g. "mark returned" / "assign" without leaving the
  palette). v1 contextual actions **navigate** to the entity's action page; true in-palette mutations
  need confirmation/undo UX + CSRF-safe forms and are deferred. _(Decision: out of scope for v1.)_
- Migrating to the `cmdk` library. _(Decision: keep hand-rolled + add ARIA.)_
- Fuzzy-ranking library, `pg_trgm` GIN substring indexing, match-substring highlighting.
- A second gating table. The palette already reads the sidebar's catalogue; this spec keeps it that way
  (§5.1) rather than duplicating the rules.
- Changing any schema, or any read/write behavior of the searched entities.

## 3. Users & job-to-be-done

Every authenticated user. Job: **get to a specific place or thing, or start a specific task, in two
keystrokes** — scoped to exactly what their role permits. A territory servant searches territories &
buildings; a secretary searches publishers & events; a board-only user sees only board pages, documents,
and the board's quick-actions. The palette must feel like a personalized index of "things I can do here",
never a listing of features I can't access.

## 4. Current implementation background (verified 2026-12)

- **Palette:** custom, built on `Dialog` + `Input` (no `cmdk`), `CommandPalette.tsx` (180 lines).
  - `getNavigationItems(permissions)` is a **private function in `CommandPalette.tsx:25-49`**, not a
    separate module. It composes `buildTabBar`, `buildPersonalItems` and `buildManagementSections` from
    `shared/ui/navigation-config.ts` (lines 114, 302, 140), adds the parts of Réglages from
    `permissions.settingsLinks` (labels from `SETTINGS_ENTRY_DISPLAY`, `settings-entries.ts:42`), and adds
    « Pionniers » under Activité. Its dedupe (line 48) is by `id`. At full rights it yields about 35 entries;
    count them by reading the function before quoting a figure.
  - The filter is `label.includes()` on the lower-cased label (`CommandPalette.tsx:69`): no diacritic folding.
    The help search already folds diacritics in memory (`features/help/model/search-help-articles.ts:17`,
    `normaliseHelpText`); reuse that idea for the palette's static entries.
  - Keyboard nav uses a **positional** `selectedIndex` that resets to 0 when `filtered.length` changes
    (`CommandPalette.tsx:80-84`). Rows are `<button>`s with `data-selected` (`:148-158`);
    `onMouseEnter` sets the selection (`:154`), so hover === selection.
  - Dialog anchor is `top-[20%]` (`:122`), `showCloseButton={false}`. The footer already uses `Kbd` from
    `@unitae/ui` (`:1`, `:167-173`).
- **Trigger:** `AppLayout.tsx:52-58` toggles it on ⌘K / Ctrl+K; `openSearch` is passed to the sidebar and the
  mobile header (`:75`, `:82`). The mobile search button already exists.
- **Data flow:** the palette receives `permissions: AppSidebarPermissions` as a prop (`AppLayout.tsx`,
  `CommandPalette.tsx:51-55`). `AppSidebarPermissions` is an alias of `NavigationPermissions`
  (`AppSidebar.tsx:30`, interface at `navigation-config.ts:28-58`): about 30 booleans plus `settingsLinks`
  and `ledGroupId`. The object is built in the loader of `shell/_authenticated-layout.tsx` (lines 134-165).
  `settingsLinks` comes from the settings catalogue (§5.1); `ledGroupId` is the group the member leads or
  deputises for (`:163`). Admin expansion happens upstream: `permissions.server.ts:84` grants every
  permission to `CanDoAnything`. The palette does **zero** data loading today.
- **File budget:** a `*/ui/*.tsx` or `shared/ui/*.tsx` component is soft **200** / hard **400** lines
  (`scripts/check-file-sizes.ts:40-42`). The old "267 lines" figure is stale. Keep the palette's logic in
  pure modules (§5.4) so the component stays well under the soft limit.
- **A11y:** none — no `role`, no `aria-activedescendant`, no live region (`CommandPalette.tsx`).
- **Theme:** `shared/ui/hooks/use-theme.ts` already exports `useTheme()` (`:51`) with three choices
  `system` / `light` / `dark` (`ThemeChoice`, `:3`). It is used by `ShellMenus.tsx:59` and
  `PreferenceRows.tsx:53`. There is no `ThemeToggle.tsx` in the repo.
- **Debounce:** `shared/ui/hooks/use-debounced-value.ts:3`, `useDebouncedValue<T>(value, delay = 300)`. Callers
  pass their own delay (`SearchInput.tsx:23`, `viewer.tsx:170` uses 200).

### Reuse targets — corrected 2026-12

- **Territories:** `computeFilters(params, { searchHolders })` in `territory-filters.server.ts:12`. The
  `search` branch (`applySearchFilter`, `:110`, private) matches the number, the normalised street, and
  **the name of the current attributee**. The territories list passes
  `searchHolders: canViewAttributions` (`territories/routes/territory/list.tsx:57`). A palette search must do
  the same, or a typed name reveals which territory a person holds. Reuse
  `computeFilters(new URLSearchParams({ search: q }), { searchHolders })`.
- **Buildings:** `computeFilters(params)` in `building-filters.server.ts:12`; the search branch
  (`searchFilter`, `:67`) is private and matches number and normalised street only — no holder search.
- **My attributions:** `attribution-filters.server.ts:16` `computeFilters(params)`; its `applySearchFilter`
  (`:56`) is private. A dedicated query on `Attribution.publisherId = memberId` is simpler.
- **Publishers:** `getPublishersWithGroup` does **not exist**. The publisher list filters with
  `publisherListWhere(congregationId, filters)` (`publishers/server/list-publishers.server.ts:79`), which is not
  in the publishers barrel and matches **non-normalised** `firstname`/`lastname` (`:89-90`). Its search
  parameter is `q` (`model/publisher-list-filters.ts:50`). Write a dedicated `searchPublishers` on
  `firstnameNormalized` / `lastnameNormalized` (`schema.prisma`, `model Member`) with `stripDiacritics(q)`.
- **Events:** `event-filters.server.ts` no longer exists. The events list is windowed by `listWindow`
  (`events/model/list-window.ts:65`) and has no name search. The field is **`name`** (`schema.prisma`,
  `model Event`, line 1042), plus `description`. Visibility is **`seenBy(viewer)`**
  (`events/server/event-visibility.server.ts:81`), taken through `eventViewerOf` (`:69`). Both are exported
  from `events/index.server.ts` (lines 28-33).
- **Documents:** there are **two** models. `BoardDocument` (`title`, `visibleFrom`, `visibleUntil`,
  `schema.prisma` ~`:531-538`) holds PDFs and their versions. `BoardDynamicDocumentSettings` (`title`,
  `visibleFrom`, `visibleUntil`, ~`:591-600`) holds dynamic documents. A reader sees a document only inside
  its window (`board-reading.queries.ts:44` `visibleAt`, applied at `:66`) and only in sections whose role
  filter admits them (`section-visibility.server.ts:16` `buildSectionVisibilityFilter`). That filter has **no
  manager bypass** (its comment says so). The palette should apply the same two conditions.
- **My attributions:** the current member is `context.get(currentAccountContext).member` — nullable
  (`sanitize-account.server.ts:15`, used as `currentUser.member?.…` in the layout). When null, omit the
  group (no fallback lookup).
- **Substring reality:** `{ contains }` = `%q%` cannot use the btree normalised indexes → sequential scans.
  Fine at congregation scale; do not claim indexes accelerate it.

## 5. Design overview

Keep the hand-rolled palette. Split responsibilities into a **static command registry** (client-safe, pure,
built from the navigation and settings catalogues the sidebar already uses), a **server search endpoint**
(gated by the `Set<Permission>` and by the event viewer, skip-silently), a **recents store** (localStorage),
and an **accessible, grouped palette** that merges static commands with live search.

```
buildStaticCommands(navPermissions)            recents.ts (localStorage MRU)
  (sidebar catalogue + settingsLinks + actions)              │
        └──────────────┬──────────────────────────────────────┘
                       ▼
                CommandPalette  ──(useFetcher, debounced, cancellable)──►
                       ▲                                     GET /api/command-search?q=
                       │                                            │  withScopeFromContext (RLS)
   command-list.ts (pure: filter/rank/flatten,                     │  per type: if permitted → query, cap 5
   identity-based selection, query-dependent order)                ▼
                                       features/command-palette/server/command-search.queries.ts
                                   (composes the feature barrels, index.server.ts)
                       searchTerritories · searchBuildings · searchMyAttributions
                       searchPublishers · searchEvents · searchDocuments
```

### 5.1 Static command registry — `shared/ui/command-palette/command-registry.ts` (proposal)

Client-safe, pure. Input = the `NavigationPermissions` object the layout loader already sends (the registry
reads the same booleans as the sidebar; the endpoint reads the `Set<Permission>`).

- `CommandEntry = { id; group; label; icon; keywords?: string[] } & ({ kind:'navigate'; to } |
  { kind:'action'; run } | { kind:'form'; formTo; method })`. `keywords` powers matching beyond the label
  ("retention" → « Import et export » / data settings).
- **Navigation: reuse, do not mirror.** The entries come from `buildTabBar`, `buildManagementSections` and
  `buildPersonalItems` (`navigation-config.ts`), which already gate every sidebar item by the right its page
  checks. The parts of Réglages come from `settingsLinks`, which `settings-sections.ts` builds from a catalogue
  where each part has its own `opens` rule (`CATALOG`, line 40; `settingsLinksFor`, line 143). Today's parts:
  `general`, `publishers`, `templates`, `schedule-templates`, `part-types`, `external-speakers`, `territories`,
  `map`, `users`, `roles`, `data`, `audit` (`subscription` is an external billing link and is not listed).
  The static nav also contains dynamic paths: « Mon groupe » → `/groups/${ledGroupId}/view`.
- **Quick-create** (navigate; each gated by the right its own page checks, verified in the route module):

  | Action | Route | Gate |
  |---|---|---|
  | New territory | `/territories/territory/new` | `CanManageTerritories` (`territory/new.tsx`) |
  | New attribution | `/territories/attributions/new/available-territories` | `CanManageTerritoryAttributions` (`attributions/territories.tsx:46`). The dashboard uses this page too (`dashboard-creations.ts:22`) |
  | New building | `/territories/building/new` (singular) | `CanManageBuildings` + `CanViewProspection` (`prospection/new-building.tsx`) |
  | New event | `/programs/new` | `CanManagePrograms` (`programs/new.tsx`) |
  | New publisher | `/publishers/new` | `CanManagePublishers` |
  | New group | `/groups/new` | `CanManagePublisherGroups` |
  | New user | `/settings/users/new` | `CanManageUsers` |
  | New role | `/congregation/roles/organigram?new=1` | `CanManageRoles` (`TeamsScreen.tsx:133`) |
  | Upload document | `/board/documents/new` | `CanUploadBoardDocuments` (`documents/new.tsx:44`) |
  | New campaign (proposal) | `/territories/attributions/campaigns/new` | `CanManageTerritoryCampaigns` |

  **(proposal)** Share one list with the dashboard's « Nouveau » menu, `dashboardCreations`
  (`features/dashboard/model/dashboard-creations.ts:17`). It has no barrel, and `shared/ui` must not import a
  feature, so the list has to move to a shared or `command-palette` module first. Until then, keep the two in
  step with a test.
- **Actions — session/UI:**
  - Theme: a choice of `system` / `light` / `dark` over `useTheme()` (`use-theme.ts:51`), not a toggle. The
    entry's label names the current choice.
  - Log out: `kind:'form'` → POST `/logout` (`authentication.routes.ts`, `route('logout', …)`).
  - My profile: `/me/profile`.
  - **(proposal)** Aide: `/help`, which opens the help index.
- **Icons:** reconcile with the sidebar's icons (`navigation-config.ts` imports). Use the `Plus` / `UserPlus` /
  `CalendarPlus` / `FolderPlus` family for quick-create. The sidebar's icons are the reference, so do not invent
  new ones.

### 5.2 Server search endpoint — `features/command-palette/routes/command-search.tsx`

Registered in `app/routes.ts` as `route('api/command-search', …)` **inside** the `route('', 'shell/_authenticated-layout.tsx', [...])`
children (`routes.ts:28`), so it inherits `requireAuth` and the contexts. Other `api/…` resource routes sit
under feature layouts the same way (`territory-management.routes.ts`).

- Loader: read `permissionsContext` (Set) and `currentAccountContext`; parse `?q=`; **echo `q` back** in the JSON.
  Min length 2 (allow 1 char when purely numeric — single-digit territory/building numbers). One
  `withScopeFromContext` (RLS `SET LOCAL` mandatory); the per-type queries run serially on one connection, mind
  the transaction timeout. **Only query a type when its gate passes**, else skip silently. Cap each type at 5;
  return a per-type `hasMore` so the UI can offer "+N autres".
- **Gating map** (uses `if (permissions.has(...))`, **not** `requirePermission`, which throws a redirect
  (`route-context.server.ts:37-39`)):

  | Type | Gate | Notes |
  |---|---|---|
  | Territories | `CanViewTerritories` | `searchHolders` = `CanViewTerritoryAttributions` |
  | My attributions | membership only (`member?.id`) | **(proposal, confirm)** `/me/territories` is open to every member (`navigation-config.ts:126-129`), so the group needs no permission. Omit the group when `member` is null |
  | Buildings | `CanViewProspection` | no holder search |
  | Publishers | `CanViewPublishers` | active publishers only: `isPublisher`, `leftAt: null`, not anonymised |
  | Events | `seenBy(viewer)` (no permission) | the event page itself is gated by `seesEvent` (`events/server/event-gate.server.ts`), not by `CanViewPrograms`; the palette must agree with it |
  | Documents | `CanViewBoard` + `visibleAt` + section filter | both models (§7). No manager bypass, as on the board |
  | **(proposal)** Groups | `CanViewPublishers` or `CanManagePublisherGroups` | `group-list.tsx` opens to both |

  **(proposal, not searched in v1):** absences, emergency information, external speakers, audit log, user
  accounts, activity reports. They are sensitive, or their pages filter by rules a palette would have to
  duplicate. Confirm with the author.
- Orchestration in `features/command-palette/server/command-search.queries.ts` (read-only). It imports each
  feature's `index.server.ts` barrel — allowed for any feature by `eslint.config.js` (lines 63-71).
  It maps rows to `{ id, label, sublabel?, to, actions?: {id,label,icon,to}[] }`. **Sublabels are required**
  for people, buildings and documents (disambiguation): publisher → group; territory → address and, when
  allowed, attributee; building → street; event → date; document → section.
- Event links: `/programs/events/:eventId` (the page's `eventGate` admits every reader `seenBy` admits).
- Document links: `/board/documents/:id/viewer` for a PDF; `/board/dynamic/:id/viewer` for a dynamic document
  (`routes/board` in `routes.ts:59-64`). Confirm the id mapping when building.

### 5.3 Recents — `shared/ui/command-palette/recents.ts`

Client-safe MRU (~8) of `{ id, label, sublabel?, to, groupKey }` in localStorage; pushed on any palette
navigation. Pure list logic unit-tested; storage guarded for SSR and for blocked storage (try/catch). Shown in
the empty (no-query) state.

### 5.4 Palette UI — accessible, grouped, stateful

Rework `CommandPalette.tsx` and **split rendering** into `CommandGroup.tsx` / `CommandRow.tsx` plus the pure
`command-list.ts`. Move `getNavigationItems` out of the component into `command-registry.ts`. The component
stays near its current 180 lines, well inside the 200 soft budget.

**Selection & fetching.** Single `useFetcher().load('/api/command-search?q=…')`, debounced (`useDebouncedValue`,
the delay passed in). `.load()` aborts the prior request; additionally drop any response whose echoed `q` ≠
current input. **Identity-based selection** — track the selected entry `id`, derive the index from it;
streaming results must **never move or steal** the highlight, and must not reset to index 0. Default selection
= best-ranked row. `command-list.ts` (pure, tested): filter/rank/flatten + group assembly + active-id → index;
light relevance (exact/prefix beats substring); diacritics and case folded as in `normaliseHelpText`.

**Ordering (query-state dependent).**
- _Empty query:_ Recents → Quick actions → primary Navigation shortlist → one-line hint naming the searchable
  kinds. No search groups.
- _Active query:_ live entity groups **first** (Territoires, Mes attributions, Publicateurs, Immeubles,
  Événements, Documents, plus Groupes if adopted), then a single "Aller à / Actions" block of matching static
  entries.

**State matrix (explicit).**
- `q < min` → empty-state content; never "Aucun résultat".
- Debounce pending → keep previous results (no flash).
- In-flight → `Loader2` spinner at the input's right; **do not clear** existing results; per-group skeletons
  only on the _first_ query.
- Zero results but static matches → show static, suppress empty search groups.
- Zero everywhere → single "Aucun résultat pour «{q}»" + `SearchX` + hint.
- **Error / network failure** → static commands keep working; a quiet "Recherche indisponible" line replaces
  the search groups (never a silently-broken box).
- On close → clear fetcher data (no stale flash on reopen); return focus to the trigger.

**Accessibility (hand-rolled, full ARIA).** Input `role="combobox"` + `aria-expanded` + `aria-controls` +
`aria-activedescendant` (active option id). List `role="listbox"`. Rows `role="option"` + `aria-selected` on a
**`div`** (not `<button>` — so the inner action buttons are valid HTML). `aria-live="polite"` announcing result
counts. Verify focus restoration on close (opened programmatically via ⌘K). Manual VoiceOver pass (no component
tests — see §11). Icon-only buttons need `aria-label` (design skill, accessibility rule).

**Visual (tokens/classes, `@unitae/tokens` via Tailwind classes).** Dialog anchor and height are a proposal:
`max-h-[min(30rem,65vh)]`, anchor `top-[10%]` (the current anchor is `top-[20%]`, `:122`). Sticky opaque group
headers. Header vs sublabel differentiated (`text-[11px] uppercase tracking-wider` vs
`text-xs text-muted-foreground truncate`); groups separated by `mt-2 first:mt-0`, at most one `border-t` between
the static and live blocks. **Selected ≠ hover** — `accent` and `muted` both resolve to `--u-hover`
(`packages/design/tokens/dist/theme.css:17-19`), so the keyboard-active row gets
`data-[selected=true]:bg-accent` **+ a left marker** `border-l-2 border-primary`, hover gets
`hover:bg-accent/50`; hover-selection is suppressed during keyboard nav until the mouse moves. Two-line rows:
`flex flex-col min-w-0` + `truncate` both lines, icon `shrink-0 self-start`. Per-type icons on results.
Log out uses `hover:text-destructive` on the neutral popover. (An earlier note said `text-destructive-foreground`
"equals" `destructive`; it does not: it is `--u-danger-fg`, a legible text colour on a danger fill,
`theme.css:22`. The reason to avoid it here is that no fill is involved.) Mobile: `min-h-[44px]` rows,
tap-to-select, scroll above the keyboard. Input clear-"X" button (shares the spinner slot). Components and
tokens follow the unitae design skill; no raw Tailwind palette colours.

**Contextual actions (in-row icon buttons — decided).** Only on entity result rows, only for the
**keyboard-active** row, revealed via `opacity-0 data-[selected=true]:opacity-100` (no height change → no
reflow). Right-aligned ghost icon-buttons (`size-7`, lucide icon, French `aria-label`/tooltip), permission-gated
per action (e.g. a territory → "Voir sur la carte", "Gérer l'attribution" → `/territories/attributions/:id/edit`).
**Keyboard contract:** `Enter` = open the row's `to`; `→` enters the active row's action buttons (roving focus);
`←` / first `Esc` returns to the list, second `Esc` closes; `↑/↓` skip headers, clamp (no wrap). Actions are also
mouse-clickable. **"+N autres — affiner"**: when a type has `hasMore`, a trailing row deep-links to that module's
list with its search parameter (§12, question 2).

## 6. Role-gating model (the hard invariant)

Two enforcement points, one rule:

- **Static entries** (nav + actions): taken from the same catalogues the sidebar uses, so each entry is already
  gated by its destination's right (`navigation-config.ts`, `settings-sections.ts`). Quick-create actions carry
  the gate of their own page (§5.1). Nothing is mirrored by hand.
- **Search results**: gated in the endpoint (§5.2). A type whose gate fails **does not run**, so its group
  cannot appear. Events use `seenBy(viewer)`, the rule every reader of events takes (`events.md` → Visibility).
  Documents use the board's rule (window and section filter).

Because the endpoint never queries an unauthorised type, role-gating for search is structural, not cosmetic —
there is no client-side list to leak. Admin expansion happens upstream (`permissions.server.ts:84`,
`CanDoAnything`), so admins see everything with no special-casing.

## 7. Search query functions (per feature)

Each takes `(db, congregationId, q, limit)` — attributions also `memberId` — returns a minimal shape, and is
exported via its feature's `index.server.ts`. **TDD-first**, co-located tests (§11).

- `features/territories/server/`: `searchTerritories` (`computeFilters(new URLSearchParams({ search: q }), { searchHolders })`),
  `searchBuildings` (`computeFilters(new URLSearchParams({ search: q }))`), `searchMyAttributions(…, memberId, …)`.
  Export from `territories/index.server.ts`.
- `features/publishers/server/`: `searchPublishers` (normalised columns + `stripDiacritics`, active publishers
  only). Export from `publishers/index.server.ts`.
- `features/events/server/`: `searchEvents` (`name` / `description` `OR`, **no** date window, and `seenBy(viewer)`
  spread into the `where`). Export from `events/index.server.ts`, beside `seenBy` and `eventViewerOf`.
- `features/display-board/server/`: `searchDocuments` over `BoardDocument` and `BoardDynamicDocumentSettings`
  (`title`; `visibleAt` window; section visibility filter). Export from `display-board/index.server.ts`.
- **(proposal)** `searchGroups` (`publisher-groups`, name) and help articles. Help articles need no query at all:
  `searchHelpArticles` (`features/help/model/search-help-articles.ts:17`) already runs on the reader's visible
  articles in the client, so the palette can reuse it with the list the layout already sends (`helpSlugs`).

All read-only → `.queries.ts` placement; no `create/update/delete`, so `test:aggregate-boundaries` and CQRS-lite
are satisfied. The orchestrator `command-search.queries.ts` is also read-only and needs its own co-located test
(`test:service-test-coverage` covers `.queries.ts`, `scripts/check-service-test-coverage.ts:19`).

## 8. Data & code changes

**No schema changes.** No new dependency.

**Create**

- `shared/ui/command-palette/`: `command-registry.ts` (+test), `command-list.ts` (+test), `recents.ts` (+test),
  `CommandGroup.tsx`, `CommandRow.tsx`.
- `features/command-palette/routes/command-search.tsx`,
  `features/command-palette/server/command-search.queries.ts` (+ integration test for scoping and gating).
- Per-feature search query fns + tests (§7).
- **Help article** (CLAUDE.md rule 12): `app/features/help/content/{fr,en,pt-PT}/<slug>.md`, one per language,
  with `permission: none`, plus its row in `help.type.ts` and in the help table of `CLAUDE.md`. The palette has no « ? »,
  so it is reached from the index and search.

**Modify**

- `shared/ui/CommandPalette.tsx` — fetcher, ordered/grouped rendering, ARIA, state matrix, contextual actions,
  recents; `getNavigationItems` moves to `command-registry.ts`.
- `shared/ui/hooks/use-theme.ts` — no change needed (already exported); the palette only consumes it.
- `app/routes.ts` — register `api/command-search` under the authenticated layout (`routes.ts:28` children).
- Touched features' `index.server.ts` — export the new search fns (territories, publishers, events,
  display-board).
- `app/i18n/messages/{en,fr,pt-PT}.json` — group headers, action labels ("Nouveau territoire", "Se déconnecter",
  "Thème"…), contextual labels, "Recherche…", "Recherche indisponible", "Aucun résultat pour «{q}»", the
  empty-state hint, "+N autres". **Every language must carry every key** (`app/i18n/catalogue.test.ts`, line
  ~123 onward, checks the other languages against English). French is the default language and the wording
  reference for the congregation's vocabulary (`translation-glossary.md`); English is Paraglide's source tag.

Note: `features/command-palette/index.server.ts` is optional (the route uses a same-feature interior import); any
client `index.ts` must stay free of server re-exports (`test:server-barrel-exports`).

## 9. Permissions

Reuses existing `Permission` values only; **no new permission**. Gates per type in §5.2; quick-create gates in §5.1;
events by `seenBy` (§6). Session/UI actions (theme, log out, profile, help) are ungated: any authenticated user.

## 10. Phasing

1. **Search core + registry + palette rewrite** — `command-registry` (navigation from the catalogues, quick-create,
   session/UI actions), the endpoint, the six search query fns (territories, buildings, my attributions,
   publishers, events, documents), the accessible grouped palette (ordering, state matrix, ARIA, recents), the
   help article in three languages, and the keys in three languages. Ships the whole user-visible value together.
2. **Contextual in-row actions** — the `→`-into-actions interaction, per-entity action sets, and "+N autres"
   overflow links. Split out only if the phase 1 review wants the search core proven first; otherwise fold into
   phase 1.
3. **(proposal)** Groups and help-article search, if adopted (§12, question 5).

Inline entity mutations remain out of scope (§2).

## 11. Testing

Conventions per `docs/development/testing.md` and `CLAUDE.md`: Vitest runs in `node` with no DOM; unit tests are
co-located `*.test.ts`; integration tests are `*.integration.test.ts` against a disposable database.

- **Pure modules** (`command-registry`, `command-list`, `recents`): unit-tested, black-box, sentinel ids — assert
  on returned values, never spies (CLAUDE.md principle 8). Pure UI helpers already have `.test.ts` next to them
  (`shared/ui/navigation-config.test.ts`, `combobox-filter.test.ts`).
- **Search query fns + orchestrator** (`*.queries.ts`): **failing test first** (TDD for new service functions,
  `architecture-conventions.md` → TDD Discipline), watch it fail, then implement. Unit tests cover the gating
  skip (no permission → type absent), the nullable-member skip for attributions, the holder-name switch
  (`searchHolders`), the diacritics folding, and the `hasMore`/cap behaviour. Integration tests
  (`*.integration.test.ts`, seeded congregation, precedent `building-list.queries.integration.test.ts`) cover
  RLS scoping, the event audience (a reader the audience excludes gets no event), and the document window.
- **Tenant scoping**: every query runs inside `withScopeFromContext` and carries `congregationId`; `pnpm test:tenant-scoping`
  rejects bare-id lookups.
- **No React component tests** (no `.test.tsx` exists in the repo; the test environment is `node`) — interaction and
  ARIA are verified manually incl. a VoiceOver pass; the async-selection-stability and stale-response guards are
  exercised by hand (fast typing, killed endpoint). **(proposal)** one Playwright smoke spec in `app/tests/e2e/`:
  ⌘K opens, a known entity is found, a role without the right does not see its group.
- **Help**: the article ships in three languages; `app/features/help/entry-points.test.ts` only checks « ? » entries,
  so the palette's article is checked by review and by the help index test.
- **Gates after each slice (CI):** `pnpm test:lint`, `pnpm test:typecheck`, `pnpm test:unit:coverage`,
  `pnpm test:boundaries`, `pnpm test:aggregate-boundaries`, `pnpm test:tenant-scoping`, `pnpm test:permission-coverage`,
  `pnpm test:action-permissions` (only if an action route is added), `pnpm test:server-barrel-exports`,
  `pnpm test:service-test-coverage`, `pnpm test:file-sizes`, `pnpm test:integration`, `pnpm test:e2e`. Run
  `pnpm test:unit && pnpm test:lint && pnpm test:typecheck` before each commit.

## 12. Open questions

For the author. Items marked **(new)** appeared in the 2026-12 check.

1. **Empty-state nav shortlist** — which ~5–6 destinations lead the no-query state. Lean: a role-aware fixed set
   (Accueil, Territoires, Publicateurs, Programmes, Réglages), filtered by the same gates as the sidebar.
2. **"+N autres" target** — the search parameters differ by module: publishers `q` (`publisher-list-filters.ts:50`),
   territories and buildings `search` (`territory-filters.server.ts`, `prospection/list.tsx:43`); events have no
   name search (the list is windowed by `listWindow`), so a link there needs a parameter first. **(new: corrected
   parameter names)**
3. **Recents privacy** — recents persist entity labels (names, addresses) in localStorage on a possibly shared
   device. Lean: acceptable for labels only; no ids that survive a logout wipe — confirm.
4. **Mobile discoverability** — the mobile header already opens the palette (`AppLayout.tsx:82`). Is a button enough,
   or should search get a persistent affordance in the header? **(new: the button already exists, so the question is
   about discoverability, not existence)**
5. **Entities beyond the six** — groups, help articles, roles, event types. Proposed: groups and help (§7); not roles
   or event types in v1. **(new)**
6. **Quick-create source** — share one list with the dashboard's « Nouveau » menu (`dashboard-creations.ts`) by moving
   it out of the dashboard, or keep two lists and a test? **(new)**
7. **Event search gate** — `seenBy` alone (proposed: matches the event page's `eventGate`), or also `CanViewPrograms`?
   **(new)**
8. **Holder names in territory search** — confirm that a reader without `CanViewTerritoryAttributions` never gets
   holder matches (the territories list already does this). **(new)**
9. **Theme entry** — one entry that cycles, or three entries (system / light / dark)? The app's own choice is three. **(new)**
10. **My attributions gate** — membership only (proposal) or a permission? `/me/territories` is open to every member.
    **(new)**
11. **Documents window for managers** — the board's reader list applies `visibleAt` to everyone; should the palette
    match that exactly (proposed), or show a manager documents not yet visible? **(new)**
12. **Excluded entities** — absences, emergency information, external speakers, audit log, user accounts: confirm they
    stay out of v1. **(new)**
