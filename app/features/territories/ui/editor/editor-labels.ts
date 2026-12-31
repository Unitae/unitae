import type { EditorEntrance } from '~/features/territories/model/editor-entrance.type'
import { contentOf } from '~/features/territories/model/territory-draft'
import { type KindKey, kindGround } from '~/features/territories/model/territory-kind.type'
import * as m from '~/i18n/paraglide/messages'

/** « 12, 14 Rue Voltaire ». */
export function addressOf(entrance: Pick<EditorEntrance, 'address'>): string {
  return `${entrance.address.number} ${entrance.address.street}`
}

/** A territory's content in words, the way its type counts: « 163 foyers », « 40 numéros », « 6 commerces ». */
export function contentText(kind: KindKey, count: number): string {
  switch (kindGround(kind)) {
    case 'phones':
      return m.territories_content_phones({ count })
    case 'homes':
      return m.territories_content_homes({ count })
    case 'businesses':
      return m.territories_content_commerces({ count })
    case 'own':
      return m.territories_content_entrances({ count })
  }
}

/** What a row's number counts, where the type counts something inside each entrance; nothing for the others. */
export function unitOf(kind: KindKey): string | null {
  const ground = kindGround(kind)
  if (ground === 'phones') return m.territory_editor_unit_phones()
  return ground === 'homes' ? m.territory_editor_unit_homes() : null
}

/** The number a row shows beside its address, under `unitOf`. */
export function rowCount(kind: KindKey, entrance: EditorEntrance): number | null {
  return unitOf(kind) == null ? null : contentOf(kind, [entrance])
}

export function entrancesCount(count: number): string {
  return m.territory_editor_entrances_count({ count })
}

export function streetsCount(count: number): string {
  return m.territory_editor_streets_count({ count })
}
