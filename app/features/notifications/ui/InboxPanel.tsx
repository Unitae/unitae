import { SidePanel } from '@unitae/ui'
import { Bell, CalendarDays, FileText, type LucideIcon, MapPin } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, useFetcher, useLocation, useSearchParams } from 'react-router'
import { HELP_PANEL_PARAM } from '~/features/help'
import type { InboxItemView, InboxWhen } from '~/features/notifications/model/inbox.type'
import { INBOX_PATH, useInbox } from '~/features/notifications/ui/InboxProvider'
import { PushOffer } from '~/features/notifications/ui/PushOffer'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { useMediaQuery } from '~/shared/ui/hooks/use-media-query'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '~/shared/ui/sheet'
import { Skeleton } from '~/shared/ui/skeleton'
import { cn } from '~/shared/utils/utils'

/** From this width the notices dock beside the page, as a row-opened panel does; below, they rise as a sheet. */
const DOCKED = '(min-width: 1280px)'

const ICONS: Record<string, LucideIcon> = {
  programme: CalendarDays,
  board: FileText,
  territory: MapPin,
  'my-territories': MapPin,
}

const GROUPS: { when: InboxWhen; label: () => string }[] = [
  { when: 'today', label: m.inbox_today },
  { when: 'week', label: m.inbox_this_week },
  { when: 'earlier', label: m.inbox_earlier },
]

/** The bell's notices, beside the page while the bell is open. */
export function InboxPanel() {
  const { open } = useInbox()
  // The fetcher lives only while the panel is open: a closed panel holds no list to reload after every form sent.
  return open ? <OpenInboxPanel /> : null
}

function OpenInboxPanel() {
  const { setOpen, unread, markRead, markAllRead } = useInbox()
  const docked = useMediaQuery(DOCKED) === true
  const fetcher = useFetcher<{ items: InboxItemView[] | null; publicKey: string | null; hasDevice: boolean }>()
  const [params, setParams] = useSearchParams()
  const { pathname } = useLocation()

  // biome-ignore lint/correctness/useExhaustiveDependencies: loads once per opening; the fetcher is fresh each render
  useEffect(() => {
    fetcher.load(INBOX_PATH)
  }, [])

  // One panel at a time: opening the bell closes the help, and the help opened afterwards closes the bell.
  const helpOpen = params.has(HELP_PANEL_PARAM)
  const helpBefore = useRef(helpOpen)
  // biome-ignore lint/correctness/useExhaustiveDependencies: on opening only
  useEffect(() => {
    if (!helpBefore.current) return
    setParams(
      prev => {
        prev.delete(HELP_PANEL_PARAM)
        return prev
      },
      { preventScrollReset: true, replace: true },
    )
  }, [])
  useEffect(() => {
    if (helpOpen && !helpBefore.current) setOpen(false)
    helpBefore.current = helpOpen
  }, [helpOpen, setOpen])

  // Another page, a notice opened or any other way: the panel closes.
  const shownAt = useRef(pathname)
  useEffect(() => {
    if (pathname !== shownAt.current) setOpen(false)
  }, [pathname, setOpen])

  const close = () => setOpen(false)
  const items = fetcher.data?.items
  const readAll = (
    <Button variant="ghost" size="sm" onClick={markAllRead} disabled={unread === 0}>
      {m.inbox_mark_all_read()}
    </Button>
  )
  // Until the list answers, a device is assumed: the home-screen steps are never offered by mistake.
  const offer = <PushOffer publicKey={fetcher.data?.publicKey ?? null} hasDevice={fetcher.data?.hasDevice ?? true} />
  const body = (
    <InboxBody
      items={items}
      // A list shown stays while it reloads (after "Mark all as read"): skeletons only before the first, or a retry.
      failed={items === null && fetcher.state === 'idle'}
      loading={fetcher.data == null || (items === null && fetcher.state !== 'idle')}
      retry={() => fetcher.load(INBOX_PATH)}
      open={item => {
        if (!item.read) markRead(item.id)
      }}
    />
  )
  const foot = (
    <div className="flex items-center justify-between gap-3 border-t px-4 py-3 text-sm">
      <span className="text-muted-foreground">{m.inbox_kept()}</span>
      <Link to="/me/notifications" className="text-brand-text underline-offset-4 hover:underline">
        {m.inbox_settings()}
      </Link>
    </div>
  )

  if (docked) {
    return (
      <SidePanel title={m.inbox_title()} closeLabel={m.common_close()} onClose={close} actions={readAll}>
        <div className="flex min-h-full flex-col">
          {offer}
          <div className="flex-1">{body}</div>
          {foot}
        </div>
      </SidePanel>
    )
  }

  return (
    <Sheet open onOpenChange={next => !next && close()}>
      <SheetContent className="sm:max-w-md">
        <SheetHeader className="flex-row items-center gap-2 pr-14">
          <SheetTitle className="flex-1">{m.inbox_title()}</SheetTitle>
          {readAll}
        </SheetHeader>
        {offer}
        <div className="flex-1 overflow-y-auto">{body}</div>
        {foot}
      </SheetContent>
    </Sheet>
  )
}

interface InboxBodyProps {
  items: InboxItemView[] | null | undefined
  loading: boolean
  failed: boolean
  retry: () => void
  open: (item: InboxItemView) => void
}

function InboxBody({ items, loading, failed, retry, open }: InboxBodyProps) {
  if (loading) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    )
  }
  if (failed || items == null) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-12 text-center text-muted-foreground text-sm">
        <p>{m.inbox_error()}</p>
        <Button variant="outline" size="sm" onClick={retry}>
          {m.inbox_retry()}
        </Button>
      </div>
    )
  }
  if (items.length === 0) {
    return <p className="px-6 py-12 text-center text-muted-foreground text-sm leading-relaxed">{m.inbox_empty()}</p>
  }
  return (
    <div>
      {GROUPS.map(group => {
        const of = items.filter(item => item.when === group.when)
        if (of.length === 0) return null
        return (
          <section key={group.when} aria-label={group.label()}>
            <h3 className="px-4 pt-4 pb-1.5 font-medium text-muted-foreground text-xs uppercase tracking-wide">
              {group.label()}
            </h3>
            <ul>
              {of.map(item => (
                <li key={item.id} className="border-b last:border-b-0">
                  <InboxRow item={item} open={open} />
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

function InboxRow({ item, open }: { item: InboxItemView; open: (item: InboxItemView) => void }) {
  const Icon = ICONS[item.category] ?? Bell
  return (
    <Link
      to={item.link}
      onClick={() => open(item)}
      className="flex min-h-11 items-start gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
    >
      <span className="mt-0.5 grid size-7 shrink-0 place-content-center rounded-md bg-muted text-muted-foreground">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn(item.read ? 'text-muted-foreground' : 'font-medium text-foreground')}>{item.title}</span>
        {item.text && <span className="line-clamp-2 text-muted-foreground leading-snug">{item.text}</span>}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1.5 text-muted-foreground text-xs tabular-nums">
        {item.time}
        {!item.read && <span className="size-2 rounded-full bg-primary" role="img" aria-label={m.inbox_unread()} />}
      </span>
    </Link>
  )
}
