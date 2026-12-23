import { index, prefix, type RouteConfig, route } from '@react-router/dev/routes'

export const attendanceRoutes = [
  ...prefix('attendance', [
    index('features/attendance/routes/attendance/index.tsx'),
    route('record', 'features/attendance/routes/attendance/record.tsx'),
    route('meetings/new', 'features/attendance/routes/attendance/add-meeting.tsx'),
    route('meetings/:id/remove', 'features/attendance/routes/attendance/remove-meeting.tsx'),
    route('record.pdf', 'features/attendance/routes/attendance/record-pdf.tsx'),
    route('attendance.xlsx', 'features/attendance/routes/attendance/spreadsheet.tsx'),
    route('branch-report.pdf', 'features/attendance/routes/attendance/branch-report-pdf.tsx'),
  ]),
] satisfies RouteConfig
