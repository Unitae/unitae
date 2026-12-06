// Whose parts and services a template writer touches (6a-1c-2). A kind's, by its id: the type's page, the seeds, the
// imports and duplication write a kind's items. Or a schedule template's, from « Modèles de planning ». A type stands
// for its schedule templates (plan 9e, D2): its items are the items of the schedule templates it links.

import { TEMPLATE_PART_ITEMS, TEMPLATE_SERVICE_ITEMS } from '~/features/events/server/template-item-reads.server'

/** A kind's id, or a schedule template's. */
export type ItemOwner = number | { scheduleTemplateId: number }

/**
 * The rows an owner's items are: a kind's, the items of the schedule templates it links; a schedule template's, its own
 * items alone. Several kinds may link one schedule template, each sees its items.
 */
export function ownerWhere(owner: ItemOwner) {
  if (typeof owner === 'number') return { scheduleTemplate: { eventKinds: { some: { eventKindId: owner } } } }
  return { scheduleTemplateId: owner.scheduleTemplateId }
}

/** The owner's parts and its duties, by the sort a template item is (template-item-reads). */
export function partsWhere(owner: ItemOwner) {
  return { AND: [ownerWhere(owner), TEMPLATE_PART_ITEMS] }
}

export function dutiesWhere(owner: ItemOwner) {
  return { AND: [ownerWhere(owner), TEMPLATE_SERVICE_ITEMS] }
}
