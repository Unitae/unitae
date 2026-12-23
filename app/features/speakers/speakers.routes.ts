import { index, prefix, type RouteConfig, route } from '@react-router/dev/routes'

// Visiting-speaker pages. Mounted under the same `programs/` prefix as the
// events programme, so every URL stays where it was.
export const speakersRoutes = [
  ...prefix('programs', [
    ...prefix('external-speakers', [
      index('features/speakers/routes/programs/external-speakers/list.tsx'),
      route('new', 'features/speakers/routes/programs/external-speakers/new.tsx'),
      ...prefix('ours', [
        index('features/speakers/routes/programs/external-speakers/ours.tsx'),
        route('pdf', 'features/speakers/routes/programs/external-speakers/ours-pdf.tsx'),
      ]),
      ...prefix(':externalSpeakerId', [route('edit', 'features/speakers/routes/programs/external-speakers/edit.tsx')]),
      ...prefix('congregations/:speakerCongregationId', [
        route('update', 'features/speakers/routes/programs/external-speakers/update-list.tsx'),
        route('list-pdf', 'features/speakers/routes/programs/external-speakers/list-pdf.tsx'),
      ]),
    ]),
  ]),
] satisfies RouteConfig
