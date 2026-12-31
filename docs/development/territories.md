# Territories

How territory types, zones and assignments work in the code. For what they do in the app, read the [product page](../product/territories.md). The maps are described in [Architecture › Maps](architecture.md#maps).

## Types

`TerritoryKind` holds one row per type and congregation, managed in **Settings › Territory types**.

- Three are built in: `Classical` (Door to door), `Phone` (Phones) and `Commerces` (Businesses). A type the congregation creates gets a random UUID as its `key`.
- Code never asks which custom type it has. It asks what the type does: which entrances it takes, what it counts, whether it is built in. `kindGround()` answers the first: `homes`, `phones`, `businesses`, or `own` for an entrance surveyed for that type alone.
- A null `name` comes from the message catalogue: the built-in types, and the hotels, universities and laundromats a congregation had before types could be created, until someone renames them.
- A `Territory` points at its type (`kindId`), and so does a `BuildingEntrance` surveyed for a custom type (`territoryKindId`, null for homes and businesses). A building has at most one entrance of a type, so `isSurveyed` and `entranceName` sit on the type.
- `Territory.type` is the old column. The database keeps it in step and nothing in the code reads it.

`save-territory-kind.server.ts` refuses a name or a letter already taken (`KindTakenError`), a letter changed once a territory of the type exists, a survey turned off once an entrance of the type exists, and zones on an instance without a base map (`NoBaseMapError`).

`remove-territory-kind.server.ts` deletes the type's assignments, the ended campaigns that covered only its territories and that nothing else refers to, its territories, its entrances, then the type, in one transaction with one audit entry. It refuses while a campaign that has not ended covers only that type (`KindInCampaignError`). It is the only path that deletes a territory that was ever assigned: `deleteTerritory` refuses one (`territory_has_history`).

The building survey saves only the entrances its form showed. One missing from the posted form because the form did not know its type is left alone, never deleted.

## Which entrances fit a type

`map-visibility.ts` decides it, for the editor, the split tool and the zones alike:

- `entrancesOfKind` — the entrances the type is made from, whatever their state.
- `fitsKindClauses` — those that can go in a territory now: surveyed, in an active building, and with something to visit. For homes and phones this depends on whether the _Phones_ type is on.

## By entrance or by zone

`TerritoryKind.mode` is `Entrance` or `Zone`. Whatever the mode, a territory holds its entrances through the same relation, so nothing downstream asks how it was made. `Territory.zone` is the drawn ring, closed, as `{ lat, lng }` points.

- `territory-zone.server.ts` saves a zone. Two zones of one type cannot overlap (`ZoneOverlapError`); on a side they share, the older territory has the entrance.
- `placeEntrancesInZones` (`zone-membership.server.ts`) puts entrances where the zones say. `findEntranceMoves` works out the same moves without making them: the editor's preview uses it, so the page announces what the save does.
- **Every write that can move an entrance goes through `followZones`** (`follow-zones.server.ts`): a change of position, survey, way in, phones, or active state. It reads the entrances concerned before and after the change, places them, and writes a `TerritoryZoneEntrancesChanged` audit entry in the same transaction.
- `followZonesEverywhere` does it for the whole congregation, in batches: a type switched to zones, an import. `followPhoneTypeSwitch` does it when the _Phones_ type is turned on or off.
- An import plans the zones it restores before writing any (`planZoneRestore` in `zone-restore.server.ts`). Its validation runs the same plan, to name the zones that will be left out.

### Locks

Two advisory locks per congregation, both in `zone-membership.server.ts`, always taken in this order and before the first write:

| Call | Takes | For |
| --- | --- | --- |
| `lockKindsMadeByZone` | the modes, shared; then the zones, when a type is made by zone | A write to a building, an entrance or a territory |
| `lockKinds` | the modes, exclusive; then the zones | Creating, saving or removing a type, and an import |

Taking them after a write can block two people on each other: one holds a row the other needs, while waiting for the lock the other holds.

## Assignments

An assignment is an `Attribution`. Its rules are in `attribution.aggregate.ts` (see [Aggregate Doctrine](architecture-conventions.md#aggregate-doctrine)):

- the same publisher cannot hold the same territory twice at once (`attribution_overlap`; two periods sharing a day overlap);
- while a campaign runs, a regular assignment is refused on every territory (`campaign_mode_active`), and a territory still out is refused for the campaign (`territory_occupied`).

Whether a territory is available, out, paused or resting comes from `territoryAvailability` (`model/territory-availability.ts`), and the length of a rest from `restDaysAfter` (`model/resting-periods.ts`). **A rest is information, not a rule**: the aggregate does not check it, and a resting territory can be assigned.

`attribution-eligibility.policy.ts` says who may receive a territory: a publisher, holding one of the type's roles when it has some. It is asked when a person assigns, not when a campaign or an import does.

## Adding a feature here

- A write that can move an entrance: wrap it in `followZones`, and take the locks first.
- A new count or export: go through the territory's entrances, not its zone, so that both modes work.
- A new built-in behaviour: test it with a custom type, by entrance and by zone.
