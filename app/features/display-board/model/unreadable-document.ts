import * as m from '~/i18n/paraglide/messages'

/** Why a document's configuration was refused, in the words its form shows: each type names its own choice. */
export function unreadableDocumentMessage(type: string): string {
  switch (type) {
    case 'events-list':
      return m.board_events_list_unreadable()
    case 'table':
      return m.board_table_unreadable()
    case 'week':
      return m.board_week_unreadable()
    default:
      return m.board_programme_unreadable()
  }
}
