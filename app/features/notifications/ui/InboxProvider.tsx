import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react'
import { useFetcher } from 'react-router'

/** The address that lists the person's notices and marks them read. */
export const INBOX_PATH = '/me/notifications/inbox'

interface InboxState {
  /** Unread notices, as the bell shows them: the layout's count, less those being marked read. */
  unread: number
  open: boolean
  setOpen: (open: boolean) => void
  markRead: (id: number) => void
  markAllRead: () => void
}

const InboxContext = createContext<InboxState | null>(null)

/**
 * The bell's state, shared by every bell (the page's top bar, the phone header) and the panel. Marking read goes through
 * one fetcher that outlives the panel, so opening a notice and leaving the page still marks it.
 */
export function InboxProvider({ unread, children }: { unread: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const fetcher = useFetcher({ key: 'inbox-read' })
  const pending = fetcher.formData?.get('intent')
  const shown = pending === 'read-all' ? 0 : pending === 'read' ? Math.max(0, unread - 1) : unread

  const markRead = useCallback(
    (id: number) => fetcher.submit({ intent: 'read', id: String(id) }, { method: 'post', action: INBOX_PATH }),
    [fetcher.submit],
  )
  const markAllRead = useCallback(
    () => fetcher.submit({ intent: 'read-all' }, { method: 'post', action: INBOX_PATH }),
    [fetcher.submit],
  )
  const value = useMemo(
    () => ({ unread: shown, open, setOpen, markRead, markAllRead }),
    [shown, open, markRead, markAllRead],
  )
  return <InboxContext.Provider value={value}>{children}</InboxContext.Provider>
}

export function useInbox(): InboxState {
  const inbox = useContext(InboxContext)
  if (inbox == null) throw new Error('useInbox outside InboxProvider')
  return inbox
}
