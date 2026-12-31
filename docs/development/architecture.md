# Architecture

## Member, UserAccount, and the four valid personas

Identity is split across two tables:

- **`Member`** — a person currently part of *this* congregation. Holds identity (firstname/lastname, demographics, phone), publisher status (`isPublisher`, `type`, `baptismDate`, `isAnointed`, `isHelder`, `isServant`), and three orthogonal lifecycle flags: `leftAt` (soft-leave; reversible), `inactiveAt` (publisher has reported no preaching for 6 consecutive monthly reports; reversible, auto-cleared on the next report where they preached; see `app/features/publishers/server/evaluate-inactive-status.server.ts`), and `anonymizedAt` (GDPR scrub; irreversible).
- **`UserAccount`** — a login. Holds email, password, tokens. Optionally points 1:1 at a `Member` via `memberId`. When `memberId` is null, the account belongs to a circuit overseer or external admin who is not in this congregation; the account carries fallback `firstname`/`lastname` for display.

Four valid combinations, all real personas:

| Persona | Member | UserAccount |
|---|---|---|
| Publisher who logs in | ✓ (`isPublisher=true`) | ✓ → member |
| Publisher without account | ✓ | ✗ |
| Ministry-school student | ✓ (`isPublisher=false`) | optional |
| Circuit overseer / external admin | ✗ | ✓ (no member link) |

FK target rule of thumb:

- **Action requires a login** → FK targets `UserAccount`. Examples: audit `actorId`, `Event.createdBy`, `BoardDocument.viewedBy`, `BoardDocumentVersion.uploadedBy`, all token tables, `UserRoleAssignment.user`.
- **Subject is a person in the congregation** → FK targets `Member`. Examples: `Attribution.publisherId`, `PublisherActivity.publisherId`, `Item.{assigneeId,assistantId}`, `ItemRoom.{assigneeId,assistantId}`, `PublisherGroup.{members,responsible,deputy}`, `MemberRoleAssignment.member`.

Helpers: `account.member?.firstname ?? account.firstname` for display (use the `accountDisplayName` helper in `app/shared/utils/display-name.ts`); `currentUser.member?.id` to get the linked member id from the session-loaded account.

## High-Level Architecture

```
                         ┌──────────────────┐
                         │  Reverse Proxy   │
                         │   your.domain    │
                         └────────┬─────────┘
                                  │
                    ┌─────────────┼─────────────┐
                    │             │             │
              ┌─────▼──────┐ ┌────▼─────┐ ┌─────▼─────┐
              │  Web Pod   │ │ Web Pod  │ │ Web Pod   │
              │ (port 8080)│ │(port 8080│ │(port 8080)│
              └─────┬──────┘ └────┬─────┘ └─────┬─────┘
                    │             │             │
         ┌──────────┴─────────────┴─────────────┘
         │
    ┌────▼─────┐    ┌───────┐    ┌──────────┐    ┌──────────────┐
    │PostgreSQL│    │ Redis │    │  Worker  │    │ File Storage │
    │   (PVC)  │    │ (PVC) │    │ (BullMQ) │    │ (S3 or local)│
    └──────────┘    └───────┘    └──────────┘    └──────────────┘
```

## Multi-Tenancy Model

```
┌─────────────────────────────────────────────────────────┐
│                      Platform                           │
│                                                         │
│  ┌─────────────────┐  ┌──────────────────┐              │
│  │ Congregation A  │  │  Congregation B  │   ...        │
│  │ (slug: lyon)    │  │  (slug: paris)   │              │
│  │                 │  │                  │              │
│  │  Members        │  │  Members         │              │
│  │  UserAccounts   │  │  UserAccounts    │              │
│  │  Territories    │  │  Territories     │              │
│  │  Buildings      │  │  Buildings       │              │
│  │  Attributions   │  │  Attributions    │              │
│  │  Activities     │  │  Activities      │              │
│  │  Events         │  │  Events          │              │
│  │  Settings       │  │  Settings        │              │
│  │  Board Docs     │  │  Board Docs      │              │
│  └─────────────────┘  └──────────────────┘              │
│                                                         │
│  Global: Permission (48 permission definitions)         │
│  Global: PasswordResetToken, EmailVerificationToken,    │
│          CalendarFeedToken                              │
└─────────────────────────────────────────────────────────┘
```

## Request Flow

1. **Reverse Proxy** (Traefik/Nginx) routes incoming requests to web pods
2. **React Router** matches route, runs middleware then loader/action
3. **`requireAuth()`** middleware (from `app/shared/auth/middleware.server.ts`) authenticates user, resolves the full effective permission set, checks GDPR consent, and sets typed context. The `_required` parameter on the function signature is retained for call-site compatibility but no longer used — see [Permissions and Roles](permissions-and-roles.md)
4. **Loader/action** reads context via `context.get(currentAccountContext)`, `context.get(congregationContext)`, `context.get(permissionsContext)`
5. **`withScopeFromContext(context, fn)`** opens a PostgreSQL transaction with `SET LOCAL` for Row-Level Security
6. **Service functions** (`features/*/server/`) receive the scoped `TransactionClient` and handle business logic
7. **Route component** renders with loader data

```
Middleware → requireAuth()
           → verifySession(request)                          // authenticates user, returns congregation
           → resolveEffectivePermissions(userId, congId)     // unions direct + role-mediated permissions
           → enforceGdprConsent(userId)                      // redirects to /consent if not granted
           → context.set(currentAccountContext, currentUser)
           → context.set(congregationContext, congregation)
           → context.set(permissionsContext, permissions)

Route     → context.get(currentAccountContext)             // read current user
          → withScopeFromContext(context, async db => { ... })
          → db is a TransactionClient scoped by RLS
          → service functions receive db as first parameter
```

### Token-resolved public routes

A small number of routes are reachable without a Unitae session because the client (e.g. a calendar app) cannot send our authentication cookie. These routes authenticate the request with an opaque per-user token in the URL instead. The flow:

1. The route is registered **outside** the authenticated layout in `app/routes.ts` — no `requireAuth` middleware runs.
2. The loader looks up the token via `unscopedDb` (token tables have no `congregationId` and no RLS).
3. The loader resolves `congregationId` from the token's user record.
4. The loader wraps data queries in `withScope(congregationId, ...)`, exactly like authenticated routes — RLS enforces tenant isolation in the same way.

Currently used by `/feed/:token/calendar.ics` (personal calendar subscription). Reusable for any future read-only personal feed.

## Data Isolation

Tenant isolation uses **PostgreSQL Row-Level Security (RLS)** activated via `SET LOCAL` inside transactions.

- **`db` and `unscopedDb`** are the **same** `PrismaClient` instance — there is no Prisma extension or automatic injection
- **`withScope(congregationId, fn)`** runs `fn` inside a `$transaction` that first executes `SET LOCAL app.congregation_id = '<id>'`. The `SET LOCAL` is automatically rolled back when the transaction ends, preventing context leakage through the connection pool
- Without `SET LOCAL` (outside `withScope`), RLS policies permit all rows — this is the "unscoped" mode
- RLS only works when the runtime connects as a **non-superuser** role. A superuser / `BYPASSRLS` role defeats `withScope` entirely, so the app probes the role at boot and **fails closed in production** (refuses to start) via `assertRuntimeRoleEnforcesRls` — see [Row-Level Security](row-level-security.md)

When to use each:

| Context | Method | Example |
|---------|--------|---------|
| Authenticated routes | `withScope(congregationId, async db => { ... })` | Territory list, publisher creation |
| Login, setup, health | `unscopedDb` directly | Password validation, health check |
| Background workers | `withScope(congregationId, ...)` or `unscopedDb` | Sync jobs use `withScope`, email jobs use `unscopedDb` with explicit `where` |

**Scoped models** (all carry `congregationId` and are isolated by RLS):
- **Identity**: Member (person currently in the congregation), UserAccount (login), MemberRoleAssignment (identity-role memberships)
- **Auth**: Role, RolePermission, UserRoleAssignment (management-role memberships)
- **Board**: BoardSection, BoardSectionVisibilityRole, BoardDocument, BoardDocumentVersion, BoardDocumentView, BoardDynamicDocumentSettings
- **Territories**: Territory, TerritoryKind, TerritoryKindAllowedRole, Attribution, Building, BuildingEntrance, BuildingAccess, BuildingResidentialData, BuildingSync, TerritoryCardOverlay, TerritoryPerimeter, Campaign, CampaignTerritory
- **Publishers**: PublisherGroup, PublisherActivity, PioneerEnrolment, EmergencyContact, Absence
- **Events**: Event, EventTemplate, Attendance, EventAudience, EventFieldValue, EventKindField, EventKindScheduleTemplate, Schedule, ScheduleTemplate, RecurrenceRule, Item, ItemAllowedRole, TemplateItem, TemplateItemAllowedRole, PartPreset, ExternalSpeaker, OurSpeaker, SpeakerCongregation
- **Rooms** (parallel parts, [Rooms](../product/events.md#rooms)): ScheduleTemplateRoom and ScheduleRoom (a programme's rooms, the main room first, `key: 'main'`), TemplateItemRoom (the rooms a template item is held in: the main room alone, or the main room among several), ItemRoom (a meeting item's people in each room). Readers and writers: `events/server/template-rooms.server.ts`, `meeting-rooms.server.ts`, `meeting-part-rooms.server.ts`, `part-room-writes.server.ts`; the shared reading is `events/model/part-rooms.ts`.
- **Settings**: Setting, PioneerGoal
- **Notifications**: NotificationEvent, NotificationPreference
- **GDPR / Audit**: AuditLog, DataDeletionRecord, ConsentRecord

**Global models** (no `congregationId`, not scoped by RLS): Congregation, Permission, PasswordResetToken, EmailVerificationToken, CalendarFeedToken, BoardDynamicDocumentView

The authoritative list lives in `app/database/schema.prisma`.

## Authentication & Permission Flow

```
Login → validateCredentials(email, password)
      → set session cookie (userId)
      → redirect to `?redirectTo=<path>` (sanitized via safeRedirectUrl)
        or `/` when no redirectTo is present

Session expiry → verifySession bounces to /login?redirectTo=<current path>
              → after re-auth, user lands back on the original path
              → tenant mismatch, suspended congregation, expired trial,
                unverified email, and missing GDPR consent bounce bare
                (no redirectTo — those wall pages are the correct terminal state)

Protected Route → requireAuth() middleware on layout route
                → verifySession: fetch user (unscopedDb), check suspension/trial/email
                → resolveEffectivePermissions: union role-mediated grants
                  (account roles + linked-member identity roles)
                  (RolePermission joined to UserRoleAssignment); expands `CanDoAnything`
                  to every Permission value
                → context.set(currentAccountContext, currentUser)
                → context.set(congregationContext, congregation)
                → context.set(permissionsContext, Set<Permission>)

Permission Check → context.get(permissionsContext).has(Permission.CanViewTerritories) → boolean
                (resolved during requireAuth middleware, no extra DB query)
```

The end-to-end model — Permission enum, Role/RolePermission/UserRoleAssignment tables, built-in vs custom roles — is documented in [Permissions and Roles](permissions-and-roles.md).

## Redis Architecture

Two Redis clients serve different purposes:

| Client | Timeout | Purpose |
|--------|---------|---------|
| `redis` | 60s command, infinite retries | BullMQ queues (needs long timeouts for job processing) |
| `redisRateLimit` | 2s command, 0 retries | Authentication rate limiting: sign-in, two-step verification, password change, password reset, registration, confirmation links (fails fast; every guard fails closed) |

Both share the same host/port/password configuration.

## File Storage

Two storage drivers, selected automatically based on `S3_ENDPOINT`:

| Condition | Driver | Storage location |
|-----------|--------|------------------|
| `S3_ENDPOINT` is set | S3 | S3-compatible bucket |
| `S3_ENDPOINT` is absent | Local filesystem | `content/uploads/` (configurable via `UNITAE_STORAGE_PATH`) |

Key structure: `{congregationId}/{feature}/{uuid}.pdf`

## Maps

Every map, on screen and printed, is drawn from the instance's base map; Google is left to the address search:

- **The base map (MapLibre)** — *My territories*, a territory's page, the territory editor, *Create in bulk* and the
  *Congregation map* drawing. Protomaps vector tiles from one PMTiles
  archive named by `UNITAE_MAP_TILES` (a path or an `https://` URL), painted with `mapStyle()` from
  `@unitae/tokens/map-style`. The browser never reaches the archive: see [The base map](#the-base-map).
- **The base map (print)** — the zone of a territory made by zone (`print-map.server.ts`) and the last page of every
  card (`position-map.server.ts`), drawn by the server as vector shapes. Without a base map the card has neither.
- **Google, server side** — the proximity search (Geocoding), behind `GOOGLE_MAPS_API_KEY`. Nothing of Google
  Maps loads in the browser: the CSP lists none of its hosts and there is no consent banner.

| Variable | Required | Description |
|----------|----------|-------------|
| `UNITAE_MAP_TILES` | No | The base map's PMTiles archive. Without it the maps are hidden and the cards print without theirs: the editor finds entrances by address, *Congregation map* goes through GeoJSON |
| `GOOGLE_MAPS_API_KEY` | No | Enables the proximity search |

When the Google key is not set, proximity search falls back to text matches.

### The base map

- **`app/shared/infra/map-tiles.server.ts`** — opens the archive with `pmtiles` (a local file through one handle,
  ranged GETs on a private bucket with the storage's S3 client, or ranges over HTTP), names its *edition* from the
  header, and keeps recent tiles in memory (gzipped, LRU, 64 MB, each entry counted even when the tile is empty). Of the
  archive's index it keeps eleven entries (`MAX_INDEX_ENTRIES` is the limit the reader stays under): the header, the root
  and nine sections, about 5 MB of heap each for a worldwide archive. A failed read is never kept. The
  reader decompresses tiles itself, so the store gzips each one once.
- **`app/features/territories/routes/map/tile.tsx`** — `GET /map/tiles/:edition/:z/:x/:y`, under the authenticated
  layout: 204 outside the congregation's area or past the archive's deepest zoom, 404 for another edition, 503 when the
  archive can't be read, and
  `Cache-Control: private, max-age=31536000, immutable` otherwise (the edition is in the address).
- **`app/features/territories/server/map-area.queries.ts`** (`getMapArea`) — the congregation's area: around its
  perimeter and its placed entrances together, so the editor can reach every entrance, with a margin
  (`model/map-area.ts`). `map-tiles-area.server.ts` caches
  it per congregation and warms its tiles; `base-map.server.ts` (`getBaseMap`) gives a page its tile address and area
  (`BaseMap`, `model/base-map.type.ts`).
- **Glyphs** — `public/map-fonts/` ships the label glyphs ("Unitae Map", IBM Plex renamed under its licence; see
  `scripts/map-fonts/README.md`); `app/shell/map-fonts.tsx` answers the other ranges with Noto Sans.
- **`app/features/territories/ui/HolderTerritoryMap.tsx`** — the frame (caption, loading and failure, the entrance
  card, the notes of a zone), server-rendered; **`HolderMapCanvas.tsx`** — the map itself on `@vis.gl/react-maplibre`, loaded in the
  browser only, as its own chunk (`holder-map-chunk.ts`; the *My territories* list prefetches it while idle).
- **`app/features/territories/ui/editor/EditorMap.tsx`** — the editor's frame (status, the picked entrance's card);
  **`EditorMapCanvas.tsx`** — its map, as its own chunk: the zone's entrances (`map/use-bbox-entrances.ts`, fetched on
  `moveend`, cached by a 0.01° grid), each a button around `MapDot` (`editor-map-layers.tsx`), grouped up to zoom 14
  with `supercluster` (`editor-clusters.ts`; the former Google clusterer's values, one zoom level lower since MapLibre's
  tiles are 512 px), the outline as a GeoJSON layer, the address search and status chips. Used by the territory editor
  and *Create in bulk*. What it shares with the zone editor (the base, the entrances as pins, the controls) is
  `editor-base-map.tsx`.
- **`app/features/territories/ui/zone-editor/`** — the editor of a territory whose type is made by zone. The person only
  draws; the zone decides which entrances the territory holds.
  - `use-zone-editor.ts` holds the zone drawn here, `null` until it is drawn or moved, so opening the shape is not a
    change. `use-zone-drawing.ts` drives terra-draw (`card-overlay-draw.ts`, shared with *Congregation map*):
    a point near a neighbour goes to its corner, else its side (`model/zone-drawing.ts`), so two zones share an edge.
  - What the zone would change comes from `POST /territories/api/zone-preview`, which writes nothing. It finds the moves
    with `findEntranceMoves`, the function the save applies, so the page announces what the save does.
    An answer is kept with the zone it is about, and the page claims nothing about a zone it has no answer for.
  - An edge that follows a road (`use-road-edge.ts`) comes from `POST /territories/api/road-path`.
    `road-path.server.ts` reads the roads in the base map's zoom 15 tiles, `model/road-route.ts` finds the way.
    The way is simplified to 0.25 m, under the overlap allowed between two zones, so two that follow one street from
    different corners can share it. `model/road-joint.ts` cuts what two roads overshoot at their junction.
    terra-draw takes points one click at a time, so `road-laying.ts` clicks for the person while a zone is drawn.
  - The form posts `zone`: the corners, or `unchanged`. The presence of the field says which editor posted;
    `lockGroundMode` refuses it when the type changed its mode since.
- **Territory types** — `TerritoryKind`, one row per type and congregation, managed in *Settings › Territory types*.
  - A `Territory` points at its type (`kindId`), and so does a `BuildingEntrance` surveyed for a custom type
    (`territoryKindId`, null for homes and businesses). There is no separate table for the entrances' names: a building
    has at most one entrance of a type, so `isSurveyed` and `entranceName` sit on the type.
  - Code never asks which custom type it has. It asks what the type does: which entrances it takes, what it counts,
    whether it is built in. Only `Classical`, `Phone` and `Commerces` are known by their key.
  - A null `name` is a name from the message catalogue: the built-in types, and the hotels, universities and
    laundromats a congregation had before types could be created, until someone renames them.
  - Removing a type deletes its attributions, territories and entrances in one transaction, in that order, and writes
    one audit entry with the counts. It is the only path that deletes an attributed territory: `deleteTerritory`
    still refuses one.
  - The survey saves only the entrances its form showed. An entrance missing from the posted form because its type is
    unknown to the form is left alone, never deleted.
- **By entrance or by zone** — `TerritoryKind.mode`, chosen in *Settings › Territory types*. Whatever the mode, a territory
  holds its entrances through the same relation, so nothing downstream asks how it was made.
  - `zone-membership.server.ts` places entrances. A write that can move one (survey, building, import, sync) first takes
    `lockKindsMadeByZone`: a shared lock on the modes, then an exclusive one on the zones when a type is by zone.
  - Creating, saving or removing a type takes `lockKinds`: the modes, then the zones, exclusively. An import takes it
    too. When a saved type becomes by zone, `followZonesEverywhere` places its entrances.
  - An import plans the zones it restores before writing any (`zone-restore.server.ts`, `planZoneRestore`). Its
    validation runs the same plan, to name the zones that will be left out.
- **`app/features/territories/ui/map/maplibre-base.ts`** — what the territory maps share: MapLibre is told its worker's
  address (`setWorkerUrl`, since bundling moves it away from its module) and the base style (`useBaseStyle`, light or
  dark with the page). What counts as the base map failing is `baseMapFailed` (`app/features/territories/ui/map/map-state.ts`).
- `server.js` compresses `/map-fonts/` responses (protobuf is not compressible by default).

### The printed card and the zones map

- **The last page of a territory's card** — where the territory is in the congregation's. `model/position-map.ts` decides what it shows: the marker (the first entrance's building, or the middle of the zone for a territory made by zone) over the congregation's `TerritoryCardOverlay` zones, or its `TerritoryPerimeter` when there are none. `server/position-map.server.ts` reads the tiles and `ui/PrintedPositionMap.tsx` draws them in greys, so that the zones are the colour of the page and the yellow marker stands out. It shares its framing and tile reading with the map of a zone (`print-map.ts`, `print-map.server.ts`), but names places instead of streets, drops from a region its streets and the limits of its villages, and thins its lines so that the file stays light. When the base map misses a tile that shows part of the zones, the boundary or the marker, or doesn't answer within eight seconds, the card ends without the page and the logs say why.
- **`app/features/territories/ui/CardOverlayMap.tsx`** — the *Congregation map* (`/settings/map`) is the frame, **`CardOverlayMapCanvas.tsx`** the MapLibre map (zones and perimeter as GeoJSON layers, the others faded while one shape is worked on), and **`card-overlay-draw.ts`** starts [Terra Draw](https://terradraw.io/) on it through `terra-draw-maplibre-gl-adapter`. One `TerraDraw` instance drives both "draw new" (`TerraDrawPolygonMode`, whose `undo()` backs *Annuler le dernier point*) and "edit existing" (`TerraDrawSelectMode`); GeoJSON↔`CardOverlayPath` conversion stays in `card-overlay-map-bridge.ts`. The map turns style diffing off so a theme switch fires `style.load`, on which terra-draw is started again (its layers are not in our style). Its bounds are `reachAround(area)` (about 10 km beyond the area), and the tile route serves that reach to `CanConfigureTerritorySettings` holders.
- **`app/features/territories/ui/ColorPicker.tsx`** — small Popover with a curated 8-swatch palette + a custom-color tile. Used in the new-zone draft form and the per-zone metadata edit dialog.

### Bbox endpoint

`GET /territories/api/entrances-in-bbox?bbox=swLat,swLng,neLat,neLng&territoryId=:id` returns `{ entrances, truncated, total }`. `entrances` is capped at 1500; `truncated` flags when the cap is hit and `total` carries the unfiltered count for the truncation hint. For a type made by zone, it returns the territory's own entrances and those a zone would take (`zoneMapWhere`). Source: `app/features/territories/server/buildings.server.ts → getEntrancesInBbox`. Routed via `app/features/territories/routes/api/entrances-in-bbox.tsx`. RLS-scoped via `withScopeFromContext`.

### Notes

- `BuildingEntrance` carries a stored centroid (`latitude` / `longitude`) recomputed on building add/remove and on a building's coord change. Maintained by `recalculateEntranceCentroid` in `update-buildings-in-entrance.server.ts`, called by `editBuilding`, `updateBuildingsInEntrance`, `deleteBuilding` for an entrance the building shared, and the survey for the entrances it creates or a shared one the building leaves. `createBuilding` and the address sync (`saveSyncedAddresses`) write a new entrance's position directly, since it holds a single building; an import works it out from the archived buildings (`importBuildingEntrances`).
- The editor's reassignment flow validates source territory + entrance link before disconnect/connect, runs everything in a single Prisma transaction, and audits each move as `EntranceReassigned` (see [Audit Logging](#audit-logging)).

## Territory Search & Geocoding

The shared filter row on `/territories`, `/territories/attributions`, `/territories/attributions/new/available-territories`, `/territories/buildings` and `/territories/split-tool/*` is a single search input with three resolution paths: text-only, address-or-place auto-detect, and `@`-forced proximity. Each path produces a stable URL query (`?search=`, `?sort=`, `?page=`) so loaders are pure functions of the URL.

### Diacritic-folded text search

Names and street names are matched against **pre-normalized** lowercase + diacritic-stripped copies of the original columns, so runtime queries stay in pure Prisma `contains` (no `unaccent` extension, no raw SQL):

- `Member.firstnameNormalized`, `Member.lastnameNormalized`, `Building.streetNormalized` are NOT NULL with `''` default.
- Maintained at write-time by `app/shared/utils/strip-diacritics.ts` (`stripDiacritics(s)` = `s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()`) — called from every write path that touches the source columns: `createMember`, `updateMember`, `anonymizeMember`, `linkMemberToAccount`, `updateAccount`, `createBuilding`, `editBuilding`, `import-congregation`, and the address sync (`saveSyncedAddresses`).
- The migration `20260606000000_add_normalized_search_columns` backfills pre-existing rows in pure SQL via Postgres `translate(lower(...), 'àáâã…', 'aaaa…')` — no `unaccent` extension required, runs cleanly on managed Postgres without superuser. The SQL/JS parity of the translate map is locked by `backfill-parity.integration.test.ts`.
- Composite B-tree indexes `(congregationId, *Normalized)` match the RLS-scoped `where` shape so filter queries stay on the index.

### Address parsing

`app/features/territories/server/address-regex.ts` exposes `addressRegex = /^(\d+\s*(bis|ter|quater)?)\s+(.+)$/` — splits `12 bis Rue de la Paix` into `[number, repeater?, street]`. Used by all three filter files (`territory-filters`, `attribution-filters`, `building-filters`) to split a leading number from the street so each piece can be matched against `Building.number` and `streetNormalized` separately, while still allowing a plain text search to fall back to `streetNormalized.contains` only.

### Server-side geocoder

`app/shared/infra/geocoder.server.ts` wraps `@googlemaps/google-maps-services-js`:

- `geocode(query: string): Promise<GeocodeResult | null>` returns `null` for empty input, missing `GOOGLE_MAPS_API_KEY`, network errors, and non-OK Google statuses (`REQUEST_DENIED`, `OVER_QUERY_LIMIT`, …). Non-OK statuses are logged at error level and **not** cached.
- Results (including `ZERO_RESULTS`) are cached in Redis under `geocode:v1:<stripDiacritics(query)>` with a 90-day TTL. Empty-string sentinel for misses.
- `Client` instance is lazy so test mocks can install before construction.
- 5-second request timeout via `params.timeout`.
- `locationType` is normalized at the boundary — unknown Google enum values (e.g. a future `PLUS_CODE`) coerce to `'OTHER'` rather than corrupting the union type.

### Search intent classifier

`app/features/territories/server/search-intent.server.ts` decides whether to spend an API call:

```ts
classifySearch(raw): { freeText: string; geoQuery: string | null; forced: boolean }
```

- A leading `@` forces proximity (`forced: true`, `geoQuery = trimmed-after-@`); `@` alone returns `geoQuery: null, forced: true` so the UI can prompt for a place.
- Otherwise the geocoder is only called when the query has ≥3 tokens, contains a French street word (`rue|avenue|boulevard|place|chemin|impasse|allee|cours|quai|route|square|voie|pont`), or matches the address regex. Short ambiguous strings (`12`, `D012`, single-token surnames) stay text-only.

### Distance ranking

`app/features/territories/server/proximity-sort.server.ts`:

- `closestTerritoryPoint(origin, entrances)` returns the closest `BuildingEntrance.{latitude,longitude}` falling back to the parent `Building.{latitude,longitude}`. `Number.isFinite` guards reject NaN coords from open-data CSV imports.
- `app/shared/utils/distance.ts` exposes `haversineMeters(a, b)` and `formatDistance(meters, locale)` — the formatter cache is keyed per locale so the loader can pass `getLocale()` from Paraglide.

The list queries take an optional `origin` and give each row its distance to it (null when none of its entrances or buildings has coordinates): `listTerritoryRows` for the territories, `listOpenAttributions` (`attribution-list.queries.ts`) for the territory assignments, `listAssignableTerritories` (`assignable-territories.queries.ts`) for the territories to assign. Ordering happens in the model (`sortTerritories`, `sortAttributions`, `sortAssignable`), on the whole list.

### Loader wiring

The three list routes (`territory/list.tsx`, `attributions/list.tsx`, `attributions/territories.tsx`) follow the same shape:

1. `resolveSearchPlace(?search)` (`search-place.server.ts`) runs `classifySearch` and, when there is a place to look up, `geocode`. It returns `{ origin, notice }`: `origin` is the place found, or null.
2. The sort is clamped to the orders the route offers, `'proximity'` among them only when `origin` is set, and then the default (`sortFromUrl` on the assignment list, `parseAssignableSort`, `parseTerritorySort`).
3. The query receives `origin`, so each row carries its distance.
4. The loader returns `proximity: origin != null`, which offers the Distance order in the toolbar, and `geocodeNotice`, the discriminated union `{ kind: 'failed', query } | { kind: 'missing-query' }` that the `GeocodeNotice` component renders above the filters.

`paginationFromUrl` clamps the page to `[1, max(1, pages)]` so an out-of-range `?page=99` lands on the last page instead of rendering an empty table.

### Filter popover

`FiltersPopover` (`app/shared/ui/filters/FiltersPopover.tsx`) puts a list page's filters behind one *Filters* button, which shows the number of active filters. The page declares its options as `fields`; the selections live in the URL search params.

### Test coverage

- Unit: `stripDiacritics`, `haversineMeters`, `formatDistance`, `classifySearch` (incl. adversarial cases — `@@`, leading whitespace, single-token street words), `closestTerritoryPoint` (incl. NaN/Infinity), all three filter compute functions, `paginationFromUrl` (incl. clamp), `build-filter-chips`, `geocoder.server` (mocked Redis + Google client — cache hit/miss/malformed, `ZERO_RESULTS`, non-OK status no-cache, API throw, API key forwarding, unknown `location_type` → `OTHER`).
- Integration (require live DB): `backfill-parity` (SQL ↔ JS map equivalence), `normalized-columns` (write-through for Member create/update/anonymize), `building-normalized-columns` (Building create/edit + import-update path), `proximity-loader` (full Prisma path for both service functions).
- E2E (Playwright): `territories-search.spec.ts` — search → URL → chip → *Clear all*.

## PDF Generation

All PDF generation runs **server-side only** using `@react-pdf/renderer`. The library references Node.js globals (`process.env`) that are unavailable in the browser — never use `PDFDownloadLink` or `PDFViewer` in client components.

### Shared utility

`app/shared/infra/pdf.server.ts` exposes a single helper used by every PDF route:

```ts
renderPdfResponse(document: ReactElement<DocumentProps>, filename: string): Promise<Response>
```

It renders the JSX document to a buffer and returns a `Response` with `Content-Type: application/pdf` and `Content-Disposition: attachment`.

### Pattern

PDF downloads are plain `<a href="/path/to/pdf">` links pointing to a dedicated loader route. The loader fetches the data, calls `renderPdfResponse`, and returns the response directly — no action, no form.

```ts
// Example: app/features/.../pdf-download.tsx
export async function loader({ params, context }: Route.LoaderArgs) {
  // 1. Check permissions
  // 2. Fetch data
  return renderPdfResponse(<MyDocument {...data} />, 'filename.pdf')
}
```

### Existing PDF routes

| Route | File | Description |
|-------|------|-------------|
| `GET /territories/territory/:id/pdf` | `territories/routes/territory/pdf-download.tsx` | Individual territory card — accessible to anyone with `Permission.CanViewTerritories` or the attributed publisher |
| `GET /publishers/:id/activity/pdf` | `publishers/routes/publishers/activity-pdf.tsx` | Publisher S-21 activity report |
| `GET /territories/attributions/export/:year/pdf` | `territories/routes/attributions/pdf-export.tsx` | S-13 annual attribution report |

### Business rules

`showPhoneOnTerritoryCard(phoneTypeActive: boolean)` in `territories/server/territory-pdf.server.ts` encodes the following invariant: when dedicated phone territory cards exist (`phoneTypeActive = true`), phone entrance data is only shown on those cards — not on regular territory cards. The inverse applies when no dedicated phone cards exist.

## Audit Logging

`app/shared/domain/audit.server.ts` exposes two functions:

- **`audit(entry)`** — fire-and-forget; writes via `unscopedDb` (bypasses RLS), never throws. Use this in service functions for all normal mutations.
- **`auditInTransaction(tx, entry)`** — writes inside an existing transaction; use only when the audit record must succeed or fail atomically with the main write (rare).

### Placement rule

Audit calls belong in service functions (`features/*/server/`), **not** in route loaders or actions. The only exception is logout: there is no service function for it, so the audit call lives directly in the route action.

### actorId threading

Every service function that writes data must accept `actorId: number` — as a positional parameter right after `congregationId`, or as a field in the params interface. Routes extract it from `context.get(currentAccountContext).id` and forward it explicitly.

```typescript
// Service function
export async function updateTerritory(db, id, congregationId, actorId, params) {
  const territory = await db.territory.update({ ... })
  audit({ action: AuditAction.TerritoryUpdated, congregationId, actorId, entityType: 'Territory', entityId: id })
  return territory
}

// Route action
const currentUser = context.get(currentAccountContext)
return withScopeFromContext(context, async db => {
  return updateTerritory(db, id, currentUser.congregationId, currentUser.id, params)
})
```

### entityType convention

Always use the Prisma model name as the `entityType` string: `'Member'`, `'UserAccount'`, `'Territory'`, `'Attribution'`, `'BoardDocument'`, `'BoardSection'`, `'PublisherGroup'`, `'PublisherActivity'`, `'Congregation'`, `'TerritoryCardOverlay'`, `'TerritoryPerimeter'`. Audit logs that pre-date the User → Member/UserAccount split still use `'User'` as the historical entity type and are not rewritten.

### What is not audited

Bulk operations (`bulkDeleteBoardItems`, `bulkMoveBoardItems`) and high-frequency low-signal operations (`reorderBoardSections`) are intentionally excluded — high noise, low investigative value.

### Covered actions

The full list lives in the `AuditAction` map in `app/shared/domain/audit.server.ts`. As of writing it covers:

| Domain | When fired |
|---|---|
| Authentication | Login, logout, failed login |
| User management | User created/updated/anonymized, role assignments synced and changed |
| Roles | Role created/updated/deleted, role-permission set changed, allowed-roles changed (event parts, service parts, territory types) |
| Calendar feed | Personal token created and revoked |
| Consent | Granted, withdrawn |
| Passwords | Reset requested, changed |
| Territories | Created, updated, deleted |
| Entrances | Reassigned (`EntranceReassigned` — when the map editor moves an entrance from one territory to another); placed by the zones (`TerritoryZoneEntrancesChanged`, on the territory: the entrances that came in and those that left) |
| Attributions | Created, updated, deleted |
| Publishers | Created, updated, status changed (publisher ↔ ministry-school student), inactivated, reactivated |
| Member lifecycle | Marked as left, marked as returned |
| Account ↔ Member linking | Account linked to a Member, account unlinked from a Member |
| Publisher groups | Created, deleted |
| Publisher activity | Created, updated, deleted |
| Board documents | Created, updated, deleted |
| Board sections | Created, updated, visibility role list changed |
| Territory card overlays | Created, updated, deleted |
| Territory perimeter | Updated, cleared |
| External speakers | Created, updated, archived, unarchived |
| Congregation settings | Updated |
| Data transfer | Export, import |

## Testing

```bash
pnpm test:unit              # Unit tests (Vitest, 441+ tests)
pnpm test:unit:watch        # Watch mode
pnpm test:unit:coverage     # With coverage report
pnpm test:integration       # Integration tests (requires running PostgreSQL)
pnpm test:e2e               # E2E tests (Playwright, requires running app)
pnpm test:e2e:headed        # E2E tests with browser visible
```

## Security

- **Session**: Cookie-based (HTTP-only, `SameSite=Lax`, optional `UNITAE_COOKIE_DOMAIN` when several congregations share an instance on subdomains), 1h (prod) / 8h (dev) maxAge. `UNITAE_SESSION_SECRET` is validated at boot (min 32 chars; the example placeholder is refused) — fail-closed in production, warn-only in dev, like the RLS guard. Rotation is supported by comma-separating the value into `[current, ...previous]`: the first entry signs new cookies, the rest validate existing ones; the same secrets derive the TOTP seed encryption key so rotation does not force 2FA re-enrollment (keep the previous secret in the list until all seeds have been re-enrolled — seeds are never re-encrypted)
- **Passwords**: scrypt hashed with a 16-byte random salt and 32-byte derived key, constant-time comparison, never stored in plain text, reset via 24h single-use time-limited tokens generated with `crypto.randomBytes(32)`
- **Email verification**: Required before accessing the app, 24h single-use token. An admin who registers a congregation goes through it too, unless the instance sends no e-mail or has no account yet: the address then counts as verified at once. Pressing confirm on the link signs the person in (two-step verification still applies, and of simultaneous presses only one signs in). The link is refused once the address is verified (a password reset verifies it), for a deactivated account, or on another congregation's host; it is deleted when an admin revokes the account's sessions and, with any password-reset link, when the address changes. Logging out keeps it, since people log out of the "check your mail" page before opening it
- **Rate limiting** (via `redisRateLimit`): Login is keyed on the client IP (`LOGIN_RATE_LIMIT_IP_MAX`, default 10 / 15min) plus an instance-wide global counter (`LOGIN_RATE_LIMIT_GLOBAL_MAX`, default 100 / 15min) — deliberately **never** keyed on the target email, so no one can lock out a specific account. Password reset is limited per client (10 / 15 min) and per email (3 / 15 min, 20 / day), counted before the account lookup: the reply does not wait for the lookup, the token or the e-mail. Every guard fails closed: when Redis cannot be reached, the page says the service is temporarily unavailable, never that there were too many attempts. The two-factor challenge and the proof of the current code before a second-step change (turning it on again or off) are limited per account (`TWO_FACTOR_RATE_LIMIT_MAX`, default 5). The current-password check of a password change has its own per-account budget (`PASSWORD_CHANGE_RATE_LIMIT_MAX`, default 5). Registration attempts are limited per client (`REGISTER_RATE_LIMIT_IP_MAX`, default 10 / day; an IPv6 client is its /64), counted before the address is looked up, and confirmation links per address (20 / day, one a minute)
- **Calendar feed tokens**: 32 random bytes encoded as base64url (`crypto.randomBytes(32)`), stored as their SHA-256 like password-reset tokens (a database read or a backup yields no working address), one active per user, no automatic expiry, manually revoked or regenerated. Audited via `calendar_feed.token.created` and `calendar_feed.token.revoked` actions
- **Permissions**: 48 congregation-scoped permissions, granted only through `Role` membership (`RolePermission`, held via `UserRoleAssignment` or `MemberRoleAssignment`; see [Permissions and Roles](permissions-and-roles.md))
- **Files**: Congregation-scoped storage keys with UUID filenames (`{congregationId}/board/{uuid}.pdf`)
- **RLS**: PostgreSQL Row-Level Security for tenant data isolation
- **Log PII redaction**: Email addresses and personal data fields hashed with SHA-256 in application logs

## Related

- [Row-Level Security](row-level-security.md) — How RLS enforces tenant isolation
- [Coding Conventions](coding-conventions.md) — Patterns, philosophy, and rules
- [Background Processing](background-processing.md) — BullMQ worker architecture
