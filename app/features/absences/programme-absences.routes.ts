import { prefix, type RouteConfig, route } from '@react-router/dev/routes'

// The programme's absences page. Mounted under the same `programs/` prefix as the
// events programme, so its URL stays where it was.
export const programmeAbsencesRoutes = [
  ...prefix('programs', [route('days-off', 'features/absences/routes/programs/days-off.tsx')]),
] satisfies RouteConfig
