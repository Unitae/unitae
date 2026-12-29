import type { StatusTone } from '@unitae/ui'
import type { TerritoryStatus } from '~/features/territories/model/loan-status'
import {
  type KindKey,
  kindGround,
  kindNameOfOne,
  type TerritoryKindRef,
} from '~/features/territories/model/territory-kind.type'
import type { TerritoryQuantity } from '~/features/territories/model/territory-quantity.type'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { formatEventDate } from '~/shared/utils/event-time'

/** The loan's state on its status icon and on the bar of time gone by. */
export const LOAN_STYLE: Record<TerritoryStatus, { tone: StatusTone; bar: string }> = {
  'on-time': { tone: 'success', bar: 'bg-chart-1' },
  'due-soon': { tone: 'warning', bar: 'bg-warning' },
  overdue: { tone: 'danger', bar: 'bg-danger' },
}

/** « 23 nov. », or « 23 nov. 2025 » for another year; « 23 novembre » in long form. */
export function loanDay(date: Date | string, timeZone: string, form: 'short' | 'long' = 'short', now = new Date()) {
  const year = (d: Date | string) => formatEventDate(d, timeZone, getLocale(), { year: 'numeric' })
  return formatEventDate(date, timeZone, getLocale(), {
    day: 'numeric',
    month: form,
    ...(year(date) === year(now) ? {} : { year: 'numeric' }),
  })
}

/** What the holder has to do and by when: « À rendre le 23 nov. », « En retard depuis le 3 sept. ». */
export function dueLabel(
  status: TerritoryStatus,
  lateDate: Date | string,
  timeZone: string,
  form: 'short' | 'long' = 'short',
): string {
  const date = loanDay(lateDate, timeZone, form)
  return status === 'overdue' ? m.my_territories_overdue_since({ date }) : m.my_territories_due_on({ date })
}

/** What there is to visit: households, phone numbers, businesses or entrances, by type of territory. */
export function territoryQuantityLabel(kind: KindKey, counts: { homes: number; phones: number; entrances: number }) {
  switch (kindGround(kind)) {
    case 'phones':
      return m.my_territories_phones_count({ count: counts.phones })
    case 'homes':
      return m.my_territories_homes_count({ count: counts.homes })
    case 'businesses':
      return m.my_territories_commerces_count({ count: counts.entrances })
    case 'own':
      return m.my_territories_entrances_count({ count: counts.entrances })
  }
}

/**
 * Beside the households of a door-to-door territory, its entrances: what a walker plans the round with. Null for the
 * types whose count already is the entrances (or phone numbers), and when there are none.
 */
export function territoryEntrancesLabel(kind: KindKey, entrances: number): string | null {
  if (kindGround(kind) !== 'homes' || entrances === 0) return null
  return m.territories_content_entrances({ count: entrances })
}

/** Whether a territory of the congregation's own types has no address to count, as a market drawn on the map. */
export function holdsZoneOnly(kind: KindKey, entrances: number): boolean {
  return kindGround(kind) === 'own' && entrances === 0
}

/** A territory as its holder's page heads it: « Porte à porte », « 98 foyers », « 12 entrées », each said once. */
export function territoryHoldings(
  kind: TerritoryKindRef,
  counts: { homes: number; phones: number; entrances: number },
): string[] {
  // Nothing to visit is listed for a market or a port, whose zone holds no address: only its name is left to say.
  if (holdsZoneOnly(kind.key, counts.entrances)) return [kindNameOfOne(kind)]
  const entrances = m.territories_content_entrances({ count: counts.entrances })
  return kindGround(kind.key) === 'own'
    ? [kindNameOfOne(kind), entrances]
    : [kindNameOfOne(kind), territoryQuantityLabel(kind.key, counts), entrances]
}

/** What its size is measured in beside what there is to visit: its surveyed buildings by zone, else its entrances. */
export function territoryExtentLabel({ buildings, entrances }: TerritoryQuantity): string {
  return buildings != null
    ? m.territory_zone_surveyed_count({ count: buildings })
    : m.territories_content_entrances({ count: entrances })
}

/** On one line of a list: « 139 foyers · 9 bâtiments », the buildings only for a territory made by zone. */
export function territoryContentLine(kind: KindKey, quantity: TerritoryQuantity): string {
  if (quantity.buildings != null && holdsZoneOnly(kind, quantity.entrances)) return m.territories_content_zone_only()
  const visits = territoryQuantityLabel(kind, quantity)
  return quantity.buildings == null ? visits : `${visits} · ${m.prospection_count({ count: quantity.buildings })}`
}

export function territoryCountLabel(count: number): string {
  return m.my_territories_count({ count })
}
