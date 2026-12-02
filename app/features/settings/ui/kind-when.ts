import { dayLabel, type KindHabit } from '~/features/events'
import * as m from '~/i18n/paraglide/messages'

/** When a kind takes place, as its repetitions say: « Jeudi · 19:00 – 20:45 » for one, « 8 récurrences », « Ponctuel ». */
export function kindWhen(habit: KindHabit, kind: { wholeDays: boolean; durationDays: number }): string {
  if (habit.count === 0) return m.settings_templates_one_time()
  if (habit.count > 1 || habit.usualDay == null) return m.repetitions_count({ count: habit.count })
  const day = dayLabel(habit.usualDay)
  if (kind.wholeDays) return `${day} · ${m.events_kind_days({ count: kind.durationDays })}`
  return m.settings_templates_when({ day, start: habit.startTime, end: habit.endTime })
}
