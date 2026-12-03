import type { KindDeletion } from '~/features/events'
import * as m from '~/i18n/paraglide/messages'

/** What « Supprimer… » says goes with an event type (D67, D79): its events, its repetitions, its own templates, who is told. */
export function kindDeletionLines(deletion: Omit<KindDeletion, 'counted'>): string[] {
  const { coming, prepared, past, repetitions, scheduleTemplates, told } = deletion
  return [
    ...(coming === 0 && past === 0 ? [m.settings_kind_delete_no_event()] : []),
    ...(coming === 0 ? [] : [comingLine(coming, prepared)]),
    ...(past === 0 ? [] : [m.settings_kind_delete_past({ count: past })]),
    ...(repetitions === 0 ? [] : [m.settings_kind_delete_repetitions({ count: repetitions })]),
    ...(scheduleTemplates === 0 ? [] : [m.settings_kind_delete_templates()]),
    ...(told === 0 ? [] : [m.repetitions_end_told({ count: told })]),
  ]
}

function comingLine(coming: number, prepared: number): string {
  if (prepared === 0) return m.settings_kind_delete_coming({ count: coming })
  if (coming === 1) return m.settings_kind_delete_coming_one_prepared()
  return m.settings_kind_delete_coming_prepared({
    events: m.settings_kind_delete_coming_count({ count: coming }),
    prepared: m.repetitions_end_prepared_count({ count: prepared }),
  })
}
