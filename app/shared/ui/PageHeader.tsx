import type { LucideIcon } from 'lucide-react'

import type { BreadcrumbEntry } from '~/shared/ui/PageBreadcrumb'
import { PageTopbar } from '~/shared/ui/PageTopbar'
import { cn } from '~/shared/utils/utils'

interface PageHeaderProps {
  title: string
  titleBadge?: React.ReactNode
  subtitle?: string
  actions?: React.ReactNode
  /** The page's « ? »: at the top bar's far right, and at the end of the title's row on a phone. */
  help?: React.ReactNode
  /** The page's crumbs, ending with the page itself. Without them the trail is the page's sidebar group and title. */
  breadcrumbs?: BreadcrumbEntry[]
  /** @deprecated The trail is the way back now; this is no longer drawn. */
  backTo?: string
  /** What the page is about, drawn in a quiet tile before the title (a building, a group…). */
  icon?: LucideIcon
  /** On the icon's tile, e.g. to hide it where a map needs the room. */
  iconClassName?: string
  /** In place of the icon's tile, before the title: the day of a meeting as a date chip. */
  leading?: React.ReactNode
  /** A line of facts under the subtitle, e.g. « Territoire 14 · 14 foyers · 3 entrées ». */
  meta?: React.ReactNode
  /** Controls over what the page shows (a filter, a period), on the title's row. Actions go in the top bar. */
  controls?: React.ReactNode
  /** Right after the trail in the top bar: the arrows to the list's previous and next item. */
  trailEnd?: React.ReactNode
}

export function PageHeader({
  actions,
  help,
  title,
  titleBadge,
  subtitle,
  breadcrumbs,
  icon: Icon,
  iconClassName,
  leading,
  meta,
  controls,
  trailEnd,
}: PageHeaderProps) {
  const titleBlock = (
    <div
      className={cn(
        'flex animate-fade-in-up',
        leading ? 'items-center gap-4' : Icon ? 'items-start gap-4' : 'items-center gap-3',
      )}
    >
      {leading}
      {Icon && leading == null && (
        <span
          className={cn(
            'grid size-11 shrink-0 place-content-center rounded-lg border border-border bg-sidebar',
            iconClassName,
          )}
        >
          <Icon className="size-5 text-faint" aria-hidden="true" />
        </span>
      )}
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-2">
          <h1 className="text-h1">{title}</h1>
          {titleBadge}
        </div>
        {subtitle && <p className="mt-0.5 text-muted-foreground text-sm">{subtitle}</p>}
        {meta && <div className="mt-1.5 flex flex-wrap gap-x-3.5 gap-y-1 text-muted-foreground text-sm">{meta}</div>}
      </div>
    </div>
  )
  // On a phone the « ? » ends the title's row; from md up it sits in the top bar.
  const heading = help ? (
    <div className="flex items-start justify-between gap-3 max-md:w-full">
      {titleBlock}
      <div className="-mr-2 shrink-0 empty:hidden md:hidden">{help}</div>
    </div>
  ) : (
    titleBlock
  )

  return (
    <PageTopbar
      trail={breadcrumbs?.length ? breadcrumbs : [{ label: title }]}
      trailEnd={trailEnd}
      actions={actions}
      help={help}
    >
      {controls ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {heading}
          {/* On a phone the controls wrap under each other rather than run past the edge, on a row of their own that a
          control may span (`max-md:w-full`). */}
          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2 max-md:w-full">{controls}</div>
        </div>
      ) : (
        heading
      )}
    </PageTopbar>
  )
}
