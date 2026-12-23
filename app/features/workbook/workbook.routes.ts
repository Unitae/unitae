import { prefix, type RouteConfig, route } from '@react-router/dev/routes'

// The midweek workbook page. Mounted under the same `programs/` prefix as the events programme,
// so its URL stays where it was.
export const workbookRoutes = [
  ...prefix('programs', [route('workbook', 'features/workbook/routes/programs/workbook.tsx')]),
] satisfies RouteConfig
