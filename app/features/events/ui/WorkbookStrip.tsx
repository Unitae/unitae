import { Callout } from '@unitae/ui'
import { BookOpen, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { WorkbookRead } from '~/features/events/model/workbook-parse'
import { WORKBOOK_PROPOSAL_PARAM, type WorkbookPanelState } from '~/features/events/model/workbook-planning.type'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { Button } from '~/shared/ui/button'
import { readWorkbookPdf } from './read-workbook-pdf'

/** A week's Monday (`YYYY-MM-DD`) written out: « 1 septembre ». A day, not an instant: read in UTC. */
export function weekDay(start: string): string {
  return new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(`${start}T12:00:00Z`),
  )
}

const readError = (read: Extract<WorkbookRead, { ok: false }>) =>
  read.problem === 'language'
    ? m.programs_workbook_error_language()
    : read.problem === 'no-week'
      ? m.programs_workbook_error_no_week()
      : m.programs_workbook_error_not_workbook()

/** The browser reads the dropped PDF, posts what it read, then opens the proposal. */
function useWorkbookDrop() {
  const [, setSearchParams] = useSearchParams()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function drop(file: File) {
    setBusy(true)
    setError(null)
    try {
      const read = await readWorkbookPdf(file)
      if (!read.ok) return setError(readError(read))
      if (read.workbook.weeks.length === 0) return setError(m.programs_workbook_error_no_week())
      const response = await fetch('/programs/workbook', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(read.workbook),
      })
      if (!response.ok) return setError(m.programs_workbook_error_upload())
      // The page's loader runs again with the param: the kept workbook, then its proposal.
      setSearchParams(params => {
        params.set(WORKBOOK_PROPOSAL_PARAM, '1')
        return params
      })
    } catch {
      setError(m.programs_workbook_error_not_workbook())
    } finally {
      setBusy(false)
    }
  }
  return { drop, busy, error }
}

function DropZone({ notCoveredSince }: { notCoveredSince: string | null }) {
  const input = useRef<HTMLInputElement>(null)
  const { drop, busy, error } = useWorkbookDrop()
  const pick = (files: FileList | null) => {
    const file = files?.[0]
    if (file) void drop(file)
  }

  return (
    <div className="flex flex-col gap-3">
      {notCoveredSince && (
        <Callout tone="neutral">{m.programs_workbook_not_covered({ date: weekDay(notCoveredSince) })}</Callout>
      )}
      <label
        className="border-border bg-surface hover:border-brand focus-within:ring-ring flex cursor-pointer items-center gap-3 rounded-lg border-[1.5px] border-dashed px-4 py-3 text-sm transition-colors focus-within:ring-2"
        onDragOver={event => event.preventDefault()}
        onDrop={event => {
          event.preventDefault()
          pick(event.dataTransfer.files)
        }}
      >
        <span className="bg-hover text-muted-foreground grid size-8 flex-none place-content-center rounded-md">
          <Upload aria-hidden="true" className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-medium">{m.programs_workbook_drop_title()}</span>
          <span className="text-faint text-xs">
            {busy ? m.programs_workbook_reading() : m.programs_workbook_drop_body()}
          </span>
        </span>
        <span className="border-input pointer-events-none inline-flex h-8 items-center rounded-md border px-3 font-medium">
          {m.programs_workbook_choose_file()}
        </span>
        <input
          ref={input}
          type="file"
          accept="application/pdf"
          className="sr-only"
          disabled={busy}
          onChange={event => {
            pick(event.currentTarget.files)
            event.currentTarget.value = ''
          }}
        />
      </label>
      {error && (
        <Callout tone="danger" role="alert">
          {error}
        </Callout>
      )}
    </div>
  )
}

/**
 * What « Modifier le planning » offers about the workbook above a midweek programme: drop the PDF, fill from the kept
 * workbook, or say this week has no programme in it. The proposal itself is drawn by WorkbookProposalPanel.
 */
export function WorkbookStrip({ state }: { state: WorkbookPanelState }) {
  if (state.status === 'none') return <DropZone notCoveredSince={null} />
  if (state.status === 'not-covered') return <DropZone notCoveredSince={state.lastWeek} />
  if (state.status === 'no-week') return <Callout tone="neutral">{m.programs_workbook_no_week()}</Callout>
  if (state.status !== 'available') return null
  return (
    <div className="border-border bg-surface flex items-center gap-3 rounded-lg border px-4 py-3 text-sm">
      <span className="bg-hover text-muted-foreground grid size-8 flex-none place-content-center rounded-md">
        <BookOpen aria-hidden="true" className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium">{m.programs_workbook_available_title({ date: weekDay(state.week.start) })}</span>
        <span className="text-faint text-xs">{state.week.reading}</span>
      </span>
      <Button asChild>
        <Link to={`?${WORKBOOK_PROPOSAL_PARAM}=1`} preventScrollReset>
          {m.programs_workbook_fill()}
        </Link>
      </Button>
    </div>
  )
}
