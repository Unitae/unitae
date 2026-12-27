import { SelectionBar } from '@unitae/ui'
import { Loader2, Send, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useFetcher } from 'react-router'
import { toast } from 'sonner'

import type { BulkPublishPreview } from '~/features/events/model/bulk-publish-preview.type'
import { bulkPublishSummary } from '~/features/events/model/bulk-publish-summary'
import { bulkSelection } from '~/features/events/model/bulk-selection'
import type { ProgrammeRowData } from '~/features/events/model/programme-list.type'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/shared/ui/alert-dialog'
import { Button } from '~/shared/ui/button'
import { formatEventDate } from '~/shared/utils/event-time'
import { BulkPublishDialog } from './BulkPublishDialog'
import { BulkWithdrawDialog } from './BulkWithdrawDialog'
import { StudentSlipsButton } from './StudentSlipsButton'

type BulkResult = { ok: boolean; error?: 'invalid_payload' }
type PreviewResult = { ok: true; preview: BulkPublishPreview } | { ok: false; error: 'invalid_payload' }

interface ProgrammeBulkActionsProps {
  selected: ProgrammeRowData[]
  onClear: () => void
  timeZone: string
}

/** A bulk route answers with flash messages; a refused shape has none, so the page says it itself. */
function useBulkFetcher(onDone: () => void) {
  const fetcher = useFetcher<BulkResult>()
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to the request settling, onDone is fresh each render
  useEffect(() => {
    if (fetcher.state !== 'idle' || fetcher.data == null) return
    if (fetcher.data.ok) onDone()
    else if (fetcher.data.error === 'invalid_payload') toast.error(m.programs_bulk_invalid_payload())
  }, [fetcher.state, fetcher.data])
  return fetcher
}

/**
 * The actions on the selection, each shown only when the selection holds a programme it applies to and the reader may
 * do it: publish the drafts, put the published ones back to draft, print the S-89 slips, delete — after a list of what
 * goes.
 */
export function ProgrammeBulkActions({ selected, onClear, timeZone }: ProgrammeBulkActionsProps) {
  const statusFetcher = useBulkFetcher(onClear)
  const deleteFetcher = useBulkFetcher(onClear)
  // « Publier » asks first what it will do (design round A): the preview's answer opens the dialog, Annuler drops it.
  const previewFetcher = useFetcher<PreviewResult>()
  const [previewed, setPreviewed] = useState<BulkPublishPreview | null>(null)
  const [previewSelected, setPreviewSelected] = useState(0)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to the preview settling only
  useEffect(() => {
    if (previewFetcher.state !== 'idle' || previewFetcher.data == null) return
    if (previewFetcher.data.ok) setPreviewed(previewFetcher.data.preview)
    else toast.error(m.programs_bulk_invalid_payload())
  }, [previewFetcher.state, previewFetcher.data])
  // By the reader's schedules, not the event's status: one that reads published may hold a draft of theirs. A
  // meeting with no programme yet has nothing to publish.
  const selection = bulkSelection(selected)
  const [withdrawing, setWithdrawing] = useState(false)
  const toDelete = selected.filter(row => row.canDelete)
  const withSlips = selected.filter(row => row.printsSlips).map(row => row.id)
  const busy = statusFetcher.state !== 'idle' || deleteFetcher.state !== 'idle' || previewFetcher.state !== 'idle'
  const submit = (fetcher: typeof statusFetcher, rows: ProgrammeRowData[], action: string) =>
    fetcher.submit({ ids: rows.map(row => row.id) }, { method: 'POST', action, encType: 'application/json' })
  const day = (row: ProgrammeRowData) =>
    formatEventDate(row.startDate, timeZone, getLocale(), { weekday: 'short', day: 'numeric', month: 'short' })

  return (
    <>
      <SelectionBar
        aria-label={m.programs_selection_toolbar()}
        label={
          <>
            {m.programs_count({ count: selected.length })}
            {selection.drafts > 0 && (
              <span className="font-normal text-muted-foreground"> · {draftsSeen(selection)}</span>
            )}
          </>
        }
        clearLabel={m.programs_selection_clear()}
        onClear={onClear}
        className="max-md:hidden"
      >
        {selection.mayPublish && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setPreviewSelected(selected.length)
              submit(previewFetcher, selected, '/programs/bulk-release-preview')
            }}
          >
            {statusFetcher.state !== 'idle' || previewFetcher.state !== 'idle' ? (
              <Loader2 className="animate-spin" />
            ) : (
              <Send />
            )}
            {m.programs_bulk_publish_button()}
          </Button>
        )}
        {selection.mayWithdraw && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setWithdrawing(true)}>
            <Undo2 />
            {m.programs_bulk_withdraw_button()}
          </Button>
        )}
        {withSlips.length > 0 && <StudentSlipsButton eventIds={withSlips} />}
        {toDelete.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 />
            {m.programs_bulk_delete_button()}
          </Button>
        )}
      </SelectionBar>

      <BulkPublishDialog
        preview={previewed}
        selected={previewSelected}
        timeZone={timeZone}
        busy={busy}
        onCancel={() => setPreviewed(null)}
        onConfirm={() => {
          if (previewed == null) return
          // The meetings the dialog listed something to publish for, and only what it announced: a schedule
          // turned draft since stays as it is.
          const announced = { scheduleIds: previewed.publish.map(schedule => schedule.id) }
          statusFetcher.submit(
            { ids: bulkPublishSummary(previewed).eventIds, announced },
            { method: 'POST', action: '/programs/bulk-release', encType: 'application/json' },
          )
          setPreviewed(null)
        }}
      />
      {withdrawing && (
        <BulkWithdrawDialog
          withdraw={selection.withdraw}
          timeZone={timeZone}
          busy={busy}
          onCancel={() => setWithdrawing(false)}
          onConfirm={() => {
            statusFetcher.submit(selection.withdraw.payload, {
              method: 'POST',
              action: '/programs/bulk-unrelease',
              encType: 'application/json',
            })
            setWithdrawing(false)
          }}
        />
      )}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{m.programs_bulk_delete_title({ count: toDelete.length })}</AlertDialogTitle>
            <AlertDialogDescription>{m.programs_bulk_delete_body({ count: toDelete.length })}</AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto rounded-md bg-sidebar px-3 py-2.5 text-sm">
            {toDelete.map(row => (
              <li key={row.id} className="flex justify-between gap-3">
                <span className="truncate">{row.name}</span>
                <span className="shrink-0 text-faint tabular-nums">{day(row)}</span>
              </li>
            ))}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{m.common_cancel()}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => {
                submit(deleteFetcher, toDelete, '/programs/bulk-delete')
                setConfirmDelete(false)
              }}
            >
              <Trash2 />
              {toDelete.length > 1
                ? m.programs_bulk_delete_submit_other({ count: toDelete.length })
                : m.programs_bulk_delete_submit_one({ count: toDelete.length })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** « 3 plannings en brouillon », and how many the reader may publish when not all of them. */
function draftsSeen({ drafts, yours }: { drafts: number; yours: number }): string {
  if (yours === drafts) return m.programs_bulk_drafts({ count: drafts })
  if (yours === 0) return m.programs_bulk_drafts_none({ count: drafts })
  return m.programs_bulk_drafts_some({ count: drafts, yours: String(yours) })
}
