/** When a notice arrived, as the bell groups them: the reader's day, the six days before, or earlier. */
export type InboxWhen = 'today' | 'week' | 'earlier'

/** A notice behind the bell, worded in its reader's language. */
export interface InboxItemView {
  id: number
  /** Its definition's category key (`programme`, `board`, `territory`, `my-territories`), which picks its icon. */
  category: string
  title: string
  text: string
  /** The page it opens: a path in the app, as the e-mail's link. */
  link: string
  when: InboxWhen
  /** When it arrived: its hour today, its weekday this week, its date before. */
  time: string
  read: boolean
}

/** How long the bell keeps a notice. */
export const INBOX_KEPT_DAYS = 90

/** The oldest moment a notice the bell still keeps arrived at. */
export function inboxCutoff(now: Date): Date {
  return new Date(now.getTime() - INBOX_KEPT_DAYS * 86_400_000)
}
