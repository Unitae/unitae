import { Avatar, initials } from '@unitae/ui'
import { ChevronsUpDown, CircleHelp, LogOut, type LucideIcon, Monitor, Moon, PanelLeft, Sun, User } from 'lucide-react'
import { Link, useLocation, useSubmit } from 'react-router'
import * as m from '~/i18n/paraglide/messages'
import { ACCOUNT_SECTIONS } from '~/shared/ui/AccountPage'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '~/shared/ui/dropdown-menu'
import { type ThemeChoice, useTheme } from '~/shared/ui/hooks/use-theme'
import { useOptionalSidebar } from '~/shared/ui/sidebar'
import { forgetBrowserPush } from '~/shared/utils/forget-browser-push'
import { cn } from '~/shared/utils/utils'

const THEMES: { value: ThemeChoice; label: () => string; icon: LucideIcon }[] = [
  { value: 'system', label: m.theme_system, icon: Monitor },
  { value: 'light', label: m.theme_light, icon: Sun },
  { value: 'dark', label: m.theme_dark, icon: Moon },
]

const TRIGGER =
  'flex h-8 w-full min-w-0 items-center gap-2 rounded-md text-left text-sm outline-hidden pointer-coarse:h-11 transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-hover'

/** The congregation's initials in an ink square: the workspace mark, Linear-style. */
export function Monogram({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex size-[22px] shrink-0 items-center justify-center rounded-sm bg-foreground font-bold text-[10px] text-background',
        className,
      )}
    >
      {initials(name) || 'U'}
    </span>
  )
}

/**
 * The congregation's name at the top of the sidebar, opening what belongs to this
 * device rather than to a page: the theme, and collapsing the sidebar.
 */
export function WorkspaceMenu({
  name,
  collapsible = true,
  className,
}: {
  name: string
  /** Offer collapsing the sidebar: not from the phone header, where there is none. */
  collapsible?: boolean
  className?: string
}) {
  const [theme, setTheme] = useTheme()
  const sidebar = useOptionalSidebar()
  const canCollapse = collapsible && sidebar != null && !sidebar.isMobile

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(TRIGGER, 'px-1.5 font-semibold text-foreground', className)}>
        <Monogram name={name} />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-faint" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="font-medium text-faint text-xs">{m.theme_label()}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={value => {
            const chosen = THEMES.find(option => option.value === value)
            if (chosen) setTheme(chosen.value)
          }}
        >
          {THEMES.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <Icon className="size-4 text-faint" aria-hidden="true" />
              {label()}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {canCollapse && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={sidebar.toggleSidebar}>
              <PanelLeft className="size-4 text-faint" aria-hidden="true" />
              {m.shell_collapse_sidebar()}
              <DropdownMenuShortcut>⌘B</DropdownMenuShortcut>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The signed-in person: their profile, and signing out. A row at the foot of the
 * sidebar; on a phone, just their initials in the header.
 */
export function UserMenu({ name, compact = false }: { name: string; compact?: boolean }) {
  const submit = useSubmit()
  // In « Mon compte », the person's row shows where they are, as a sidebar entry would.
  const { pathname } = useLocation()
  const inAccount = ACCOUNT_SECTIONS.some(section => pathname === section.to)

  return (
    <DropdownMenu>
      {compact ? (
        <DropdownMenuTrigger
          aria-label={name}
          className="grid size-8 shrink-0 place-content-center rounded-md outline-hidden pointer-coarse:size-11 transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-hover"
        >
          <Avatar name={name} size="md" />
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger
          className={cn(
            TRIGGER,
            'gap-2.5 px-2 font-medium text-muted-foreground hover:text-foreground',
            inAccount && 'bg-selected text-foreground',
          )}
        >
          <Avatar name={name} />
          <span className="min-w-0 flex-1 truncate">{name}</span>
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        side={compact ? 'bottom' : 'top'}
        align={compact ? 'end' : 'start'}
        className={cn('min-w-48', !compact && 'w-(--radix-dropdown-menu-trigger-width)')}
      >
        {compact && (
          <>
            <DropdownMenuLabel className="truncate font-medium text-sm">{name}</DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem asChild>
          <Link to="/me/profile">
            <User className="size-4 text-faint" aria-hidden="true" />
            {m.account_title()}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/help">
            <CircleHelp className="size-4 text-faint" aria-hidden="true" />
            {m.help_menu_label()}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            void forgetBrowserPush().finally(() => submit(null, { method: 'post', action: '/logout' }))
          }}
        >
          <LogOut className="size-4 text-faint" aria-hidden="true" />
          {m.sidebar_logout()}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
