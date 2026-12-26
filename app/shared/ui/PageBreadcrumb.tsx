import { ChevronRight } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import * as m from '~/i18n/paraglide/messages'
import { type BreadcrumbEntry, trailFor } from '~/shared/ui/page-trail'
import { cn } from '~/shared/utils/utils'

export type { BreadcrumbEntry }

/**
 * The page's trail, on one line. From md up it ends with the page itself, in ink.
 * On a phone the title sits right below, so only the ancestors show, as the way back.
 *
 * From md up it gives way to the page's actions, by the width they leave it (the top bar makes it a container): below
 * 24rem only the way back (the nearest ancestor with a link) and the page remain, below 12rem only the way back, and
 * below 3rem, where no word would be readable, nothing.
 */
export function PageBreadcrumb({ items, className }: { items: BreadcrumbEntry[]; className?: string }) {
  const { pathname } = useLocation()
  const trail = trailFor(pathname, items)
  const last = trail.length - 1
  const wayBack = trail
    .slice(0, last)
    .map(item => item.to != null)
    .lastIndexOf(true)

  return (
    <nav aria-label={m.page_trail_aria_label()} className={cn('min-w-0', last === 0 && 'max-md:hidden', className)}>
      <ol className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-sm md:@max-[3rem]:hidden">
        {trail.map((item, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: a trail may repeat a label; its order never changes
            key={index}
            className={cn(
              'flex min-w-0 items-center gap-1.5',
              index === last ? 'shrink-[4] max-md:hidden' : 'max-w-48',
              index === last && wayBack !== -1 && 'md:@max-[12rem]:hidden',
              index !== last && index !== wayBack && 'md:@max-sm:hidden',
            )}
          >
            {index > 0 && (
              <ChevronRight
                className={cn(
                  'size-3.5 shrink-0 text-faint',
                  // First once the ancestors before it are gone.
                  (index === wayBack || wayBack === -1) && 'md:@max-sm:hidden',
                )}
                aria-hidden="true"
              />
            )}
            <TrailItem item={item} current={index === last} />
          </li>
        ))}
      </ol>
    </nav>
  )
}

function TrailItem({ item, current }: { item: BreadcrumbEntry; current: boolean }) {
  if (current) {
    return (
      <span aria-current="page" className="truncate font-medium text-foreground">
        {item.label}
      </span>
    )
  }
  if (item.to) {
    return (
      <Link to={item.to} className="truncate text-muted-foreground transition-colors hover:text-foreground">
        {item.label}
      </Link>
    )
  }
  return <span className="truncate text-muted-foreground">{item.label}</span>
}
