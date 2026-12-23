// Public server-only surface of the attendance feature (meeting attendance, the S-88 card).

export {
  countsAnyMeeting,
  eventHasAttendance,
  type LastWeekMeeting,
  listAddableKinds,
  listAttendanceServiceYears,
  listLastWeekAttendance,
  listMeetingsUnderWay,
  listServiceYearAttendance,
  nextCountedMeeting,
} from './server/attendance.queries'
