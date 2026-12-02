import type { DemoHelpLimit } from '~/features/demo'
import type { Permission } from '~/shared/types/permission'

export const HELP_LOCALES = ['fr', 'en', 'pt-PT'] as const
export type HelpLocale = (typeof HELP_LOCALES)[number]

/** The articles a reader gets when their language has no folder of its own, as messages fall back to en.json. */
export const HELP_FALLBACK_LOCALE: HelpLocale = 'en'

/**
 * The languages the help is written in, which always carry every article. Another language may lack one: its readers
 * get the English article, and the shipped-set test fails the build until it is translated.
 */
export const HELP_SOURCE_LOCALES: readonly HelpLocale[] = ['fr', 'en']

/**
 * The areas of the app the articles are grouped under, in the order the sidebar lists them, then « Mon compte », which
 * the person's menu at the foot of the sidebar opens. Each one is named by the label of its entry, so the help speaks
 * the same words as the page it is about.
 */
export const HELP_MODULES = [
  'my-territories',
  'absences',
  'board',
  'publishers',
  'groups',
  'activity',
  'organigram',
  'programs',
  'external-speakers',
  'attendance',
  'attributions',
  'campaigns',
  'territories',
  'prospection',
  'statistics',
  'settings',
  'account',
] as const
export type HelpModule = (typeof HELP_MODULES)[number]

/**
 * Not a permission: leading a field service group, as its overseer or assistant. It opens that group's reports
 * without any right, so an article about them names it beside the permissions.
 */
export const GROUP_LEADER = 'GroupLeader'

/**
 * Not a permission either: answering for a schedule template or an event kind, through a role it names. It acts on
 * that template's schedules or that kind's events without any right, so an article about them names it beside the
 * permissions.
 */
export const SCHEDULE_RESPONSIBLE = 'ScheduleResponsible'

/**
 * Nor this: answering for an event kind, through the role it names (D54). It opens that kind's repetitions without any
 * right, so an article about them names it beside the permissions. Answering for a schedule template does not.
 */
export const KIND_RESPONSIBLE = 'KindResponsible'

/** What an article may be opened by: a permission, leading a group, or answering for a schedule template or a kind. */
export type HelpAccess =
  | keyof typeof Permission
  | typeof GROUP_LEADER
  | typeof SCHEDULE_RESPONSIBLE
  | typeof KIND_RESPONSIBLE

export interface HelpArticle {
  slug: string
  locale: HelpLocale
  title: string
  /** One line for the home page and the search results. */
  summary: string
  module: HelpModule
  /**
   * The permissions of the feature, any one of which opens the article, and `GroupLeader` when leading a group also
   * opens the feature. `null` when anyone may read it.
   */
  permission: readonly HelpAccess[] | null
  keywords: string[]
  related: string[]
  order: number
  /** The Markdown body, as written in the file. Rendered on the server only. */
  body: string
}

/**
 * What an article page or the side panel draws. Every variant names the slug it answers for, so a panel never shows
 * an answer for another article. A forbidden or missing article carries no title and no body.
 */
export type HelpArticleView =
  | {
      kind: 'found'
      slug: string
      title: string
      summary: string
      module: HelpModule
      html: string
      related: { slug: string; title: string }[]
      /** In a demo copy, what the copy refuses of this task (`demoHelpLimit` in the demo feature). */
      demoLimit?: DemoHelpLimit | null
    }
  | { kind: 'forbidden'; slug: string }
  | { kind: 'missing'; slug: string }
  /** The article could not be read on the server. Shown inside the panel or the page, never in place of the app. */
  | { kind: 'error'; slug: string }
