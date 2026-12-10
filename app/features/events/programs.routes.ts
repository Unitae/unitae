import { index, layout, prefix, type RouteConfig, route } from '@react-router/dev/routes'

export const programsRoutes = [
  ...prefix('programs', [
    index('features/events/routes/programs/list.tsx'),
    route('new', 'features/events/routes/programs/new.tsx'),
    route('calendar', 'features/events/routes/programs/calendar.tsx'),
    route('bulk-delete', 'features/events/routes/programs/bulk-delete.tsx'),
    route('bulk-release', 'features/events/routes/programs/bulk-release.tsx'),
    route('bulk-release-preview', 'features/events/routes/programs/bulk-release-preview.tsx'),
    route('bulk-unrelease', 'features/events/routes/programs/bulk-unrelease.tsx'),
    route('days-off', 'features/events/routes/programs/days-off.tsx'),
    route('workbook', 'features/events/routes/programs/workbook.tsx'),
    route('repetitions', 'features/events/routes/programs/repetitions.tsx'),
    route('repetitions/new', 'features/events/routes/programs/repetitions/new.tsx'),
    route('repetitions/:ruleId/edit', 'features/events/routes/programs/repetitions/edit.tsx'),
    route('repetitions/:ruleId/end', 'features/events/routes/programs/repetitions/end.tsx'),
    ...prefix('events/:eventId', [
      // Every address of an event, its resource routes and actions included, refuses a reader it is not for.
      layout('features/events/routes/programs/events/_layout.tsx', [
        index('features/events/routes/programs/events/view.tsx'),
        route('edit', 'features/events/routes/programs/events/edit.tsx'),
        route('release', 'features/events/routes/programs/events/release.tsx'),
        route('create-programme', 'features/events/routes/programs/events/create-programme.tsx'),
        route('unrelease', 'features/events/routes/programs/events/unrelease.tsx'),
        route('change-kind', 'features/events/routes/programs/events/change-kind.tsx'),
        route('schedules/add', 'features/events/routes/programs/events/schedule-add.tsx'),
        ...prefix('schedules/:scheduleId', [
          route('publish', 'features/events/routes/programs/events/schedule-publish.tsx'),
          route('unpublish', 'features/events/routes/programs/events/schedule-unpublish.tsx'),
          route('edit', 'features/events/routes/programs/events/schedule-edit.tsx'),
          route('rename', 'features/events/routes/programs/events/schedule-rename.tsx'),
          route('rooms', 'features/events/routes/programs/events/schedule-rooms.tsx'),
          route('delete', 'features/events/routes/programs/events/schedule-delete.tsx'),
        ]),
        route('assign-part', 'features/events/routes/programs/events/assign-part.tsx'),
        route('assign-service', 'features/events/routes/programs/events/assign-service.tsx'),
        route('remove-assignment', 'features/events/routes/programs/events/remove-assignment.tsx'),
        route('delete', 'features/events/routes/programs/events/delete.tsx'),
        route('publisher-info', 'features/events/routes/programs/events/publisher-info.tsx'),
        route('candidate-facts', 'features/events/routes/programs/events/candidate-facts.tsx'),
        route('external-speaker-info', 'features/events/routes/programs/events/external-speaker-info.tsx'),
        route('reorder-parts', 'features/events/routes/programs/events/reorder-parts.tsx'),
        route('reorder-services', 'features/events/routes/programs/events/reorder-services.tsx'),
        ...prefix('parts/:partId', [route('slip', 'features/events/routes/programs/events/part-slip.tsx')]),
      ]),
    ]),
    ...prefix('external-speakers', [
      index('features/events/routes/programs/external-speakers/list.tsx'),
      route('new', 'features/events/routes/programs/external-speakers/new.tsx'),
      ...prefix('ours', [
        index('features/events/routes/programs/external-speakers/ours.tsx'),
        route('pdf', 'features/events/routes/programs/external-speakers/ours-pdf.tsx'),
      ]),
      ...prefix(':externalSpeakerId', [route('edit', 'features/events/routes/programs/external-speakers/edit.tsx')]),
      ...prefix('congregations/:speakerCongregationId', [
        route('update', 'features/events/routes/programs/external-speakers/update-list.tsx'),
        route('list-pdf', 'features/events/routes/programs/external-speakers/list-pdf.tsx'),
      ]),
    ]),
  ]),
] satisfies RouteConfig
