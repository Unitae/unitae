import { Bell } from 'lucide-react'
import { useInbox } from '~/features/notifications/ui/InboxProvider'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { cn } from '~/shared/utils/utils'

/** The bell: opens and closes the notices' panel, with the number of unread ones. */
export function InboxBell({ className }: { className?: string }) {
  const { unread, open, setOpen } = useInbox()
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      aria-label={unread > 0 ? m.inbox_bell({ count: unread }) : m.inbox_bell_none()}
      className={cn('relative text-muted-foreground', className)}
    >
      <Bell className="size-4" aria-hidden="true" />
      {unread > 0 && (
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-primary px-1 text-center font-semibold text-[10.5px] text-primary-foreground tabular-nums leading-4"
        >
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </Button>
  )
}
