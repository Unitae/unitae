import * as m from '~/i18n/paraglide/messages'

/** Who else than a person a duty may go to, after the roles allowed: « Groupes », « Texte libre » (D61). */
export function dutyHolderTags(duty: { allowsGroup?: boolean; allowsText?: boolean }): string[] {
  return [
    ...(duty.allowsGroup ? [m.programs_service_groups_tag()] : []),
    ...(duty.allowsText ? [m.programs_service_text_tag()] : []),
  ]
}
