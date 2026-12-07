import { ProgressBar } from '@unitae/ui'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'
import { Form, useFetcher, useRevalidator } from 'react-router'

import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { Button } from '~/shared/ui/button'
import { shortDay } from '~/shared/utils/format-day'
import { cn } from '~/shared/utils/utils'
import type { BuildingView } from '../model/building-list'
import { buildingSyncErrorLabel } from '../model/building-sync-error-label'

/** A run as the page receives it: the day it started instead of the instant. */
export interface SyncRunView {
  id: number
  status: 'Running' | 'Completed' | 'Failed'
  progress: number
  startedDay: string
  createdCount: number | null
  missingCount: number | null
  error: string | null
  startedBy: string | null
}

// How often the status line asks again while a sync runs: the worker writes its progress every few points.
const POLL_MS = 4_000
const STATUS_URL = '/territories/buildings/sync-status'

/** What the status resource route answers: the latest run's state, nothing of the page's data. */
interface SyncStateResponse {
  run: { id: number; status: SyncRunView['status']; progress: number } | null
}

/**
 * While a sync runs, asks only for its state every few seconds. The page's data is revalidated once, when that state
 * differs from the page's (the run ended, or another started), not on every tick. Returns the state last polled, so
 * the progress can move without a revalidation.
 */
export function useSyncPolling(run: SyncRunView | null): SyncStateResponse['run'] {
  const running = run?.status === 'Running'
  const revalidator = useRevalidator()
  const poll = useFetcher<SyncStateResponse>()
  const pollRef = useRef(poll)
  pollRef.current = poll
  const revalidatorRef = useRef(revalidator)
  revalidatorRef.current = revalidator

  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => {
      if (pollRef.current.state === 'idle') pollRef.current.load(STATUS_URL)
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [running])

  const polled = poll.data?.run ?? null
  const polledKey = polled == null ? '' : `${polled.id}:${polled.status}`
  const pageKey = run == null ? '' : `${run.id}:${run.status}`
  useEffect(() => {
    if (polledKey !== '' && polledKey !== pageKey) revalidatorRef.current.revalidate()
  }, [polledKey, pageKey])

  return polled
}

interface BuildingSyncStatusProps {
  run: SyncRunView | null
  today: string
  canSync: boolean
  onView: (view: BuildingView) => void
}

/**
 * The line under the title: when the BANO was last read and what it changed, with links to the new and missing
 * buildings; the progress while it runs; why it failed, with « Réessayer »; or that it never ran.
 */
export function BuildingSyncStatus({ run, today, canSync, onView }: BuildingSyncStatusProps) {
  const polled = useSyncPolling(run)
  const line = 'flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-sm'
  const icon = 'size-4 shrink-0 text-faint'

  if (run == null) {
    return (
      <p className={line}>
        <RefreshCw className={icon} aria-hidden="true" />
        {m.prospection_sync_status_never()}
      </p>
    )
  }

  if (run.status === 'Running') {
    // The poll may have moved on since the page loaded; a poll of another run means the page is about to catch up.
    const progress = polled?.id === run.id && polled.status === 'Running' ? polled.progress : run.progress
    const percent = new Intl.NumberFormat(getLocale(), { style: 'percent' }).format(progress / 100)
    return (
      <p className={line} role="status">
        <RefreshCw className={cn(icon, 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
        <span>{m.prospection_sync_status_running()}</span>
        <ProgressBar value={progress} max={100} size="sm" className="w-28" />
        <span className="tabular-nums">{percent}</span>
        <span className="text-faint">·</span>
        <span>{m.prospection_sync_status_running_hint()}</span>
      </p>
    )
  }

  if (run.status === 'Failed') {
    return (
      <div className={line} role="alert">
        <AlertTriangle className="size-4 shrink-0 text-warning-text" aria-hidden="true" />
        <span>
          {m.prospection_sync_status_failed({ date: shortDay(run.startedDay, today) })}{' '}
          {buildingSyncErrorLabel(run.error)} {m.prospection_sync_status_failed_kept()}
        </span>
        {canSync && (
          <Form method="post" action="/territories/buildings/sync">
            <Button type="submit" variant="link" size="sm" className="h-auto p-0">
              {m.prospection_sync_retry()}
            </Button>
          </Form>
        )}
      </div>
    )
  }

  const date = shortDay(run.startedDay, today)
  return (
    <p className={line}>
      <RefreshCw className={icon} aria-hidden="true" />
      <span>
        {run.startedBy
          ? m.prospection_sync_status_done({ date, name: run.startedBy })
          : m.prospection_sync_status_done_anonymous({ date })}
      </span>
      {run.createdCount != null && (
        <>
          <span className="text-faint">·</span>
          <ViewLink onClick={() => onView('new')}>{m.prospection_sync_new_link({ count: run.createdCount })}</ViewLink>
        </>
      )}
      {run.missingCount != null && (
        <>
          <span className="text-faint">·</span>
          <ViewLink onClick={() => onView('missing')}>
            {m.prospection_sync_missing_link({ count: run.missingCount })}
          </ViewLink>
        </>
      )}
    </p>
  )
}

function ViewLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-foreground tabular-nums underline-offset-4 hover:underline focus-visible:rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </button>
  )
}
