import { prefix, type RouteConfig, route } from '@react-router/dev/routes'

export const territoryProspection = [
  // « Créer en lot »: the territory editor's create screen that chains territories.
  route('buildings/split-territories', 'features/territories/routes/split-tool/batch.tsx'),
  // The old per-type pages, now a choice of the page above.
  ...['phones', 'hotels', 'commerces', 'campus'].map(path =>
    route(`buildings/split-territories/${path}`, 'features/territories/routes/split-tool/legacy-kind.tsx', {
      id: `split-tool-legacy-${path}`,
    }),
  ),
  route('buildings', 'features/territories/routes/prospection/list.tsx'),
  route('buildings/sync', 'features/territories/routes/prospection/sync-buildings.tsx'),
  route('buildings/sync-status', 'features/territories/routes/prospection/sync-status.tsx'),
  route('buildings/deactivate', 'features/territories/routes/prospection/deactivate-buildings.tsx'),
  // The old list pages, now views of the list above.
  ...['new', 'need-check', 'missing', 'all'].map(path =>
    route(`buildings/${path}`, 'features/territories/routes/prospection/legacy-list.tsx', {
      id: `prospection-legacy-${path}`,
    }),
  ),
  ...prefix('building', [
    route('new', 'features/territories/routes/prospection/new-building.tsx'),
    ...prefix(':buildingId', [
      route('delete', 'features/territories/routes/prospection/delete-building.tsx'),
      route('edit', 'features/territories/routes/prospection/edit-building.tsx'),
      route('edit-prospection', 'features/territories/routes/prospection/edit-building-prospection.tsx'),
      route('disable', 'features/territories/routes/prospection/disable-building.tsx'),
      route('enable', 'features/territories/routes/prospection/enable-building.tsx'),
      route('view', 'features/territories/routes/prospection/building.tsx'),
    ]),
  ]),
] satisfies RouteConfig
