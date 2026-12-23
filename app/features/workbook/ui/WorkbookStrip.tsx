import { Callout } from '@unitae/ui'
import { BookOpen, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import type { WorkbookRead } from '~/features/workbook/model/workbook-parse'
import { WORKBOOK_PROPOSAL_PARAM, type WorkbookPanelState } from '~/features/workbook/model/workbook-planning.type'
import { type SkippedWeek, type WorkbookPost, workbookPostOf } from '~/features/workbook/model/workbook-post'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { Button } from '~/shared/ui/button'
import { readWorkbookPdf } from './read-workbook-pdf'
import { isKnownReadError, type PostFailure, postFailureOf, readFailureOf } from './workbook-drop-errors'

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

const postError = (failure: PostFailure) =>
  failure === 'connection'
    ? m.programs_workbook_error_connection()
    : failure === 'forbidden'
      ? m.programs_workbook_error_forbidden()
      : failure === 'refused'
        ? m.programs_workbook_error_refused()
        : m.programs_workbook_error_upload()

/** The weeks that could not be read, named by their dates in the page's locale: « 8 et 15 septembre ». */
function skippedNotice(skipped: SkippedWeek[]): string {
  const dates = new Intl.ListFormat(getLocale(), { style: 'long', type: 'conjunction' }).format(
    skipped.map(week => weekDay(week.start)),
  )
  return m.programs_workbook_skipped({ count: skipped.length, dates })
}

// The app has no client error reporter: an unexpected failure stays in the console, for whoever looks into it.
function reportUnexpected(message: string, failure: unknown) {
  // biome-ignore lint/suspicious/noConsole: no client error reporter exists, the console is the only trace
  console.error(message, failure)
}

function readFailureMessage(failure: unknown): string {
  if (!isKnownReadError(failure)) reportUnexpected('reading a workbook failed', failure)
  const reason = readFailureOf(failure)
  if (reason === 'password') return m.programs_workbook_error_password()
  return reason === 'not-workbook' ? m.programs_workbook_error_not_workbook() : m.programs_workbook_error_read_failed()
}

/** Why the server answered no: its status, and on a refused field the message it sent, to the console. */
async function failureOf(response: Response): Promise<PostFailure> {
  // A redirect (to the sign-in page, when the session ended) is not followed: the browser shows it as opaque.
  if (response.type === 'opaqueredirect') return 'forbidden'
  const failure = postFailureOf(response.status)
  if (failure === 'refused') {
    const body: unknown = await response.json().catch(() => null)
    reportUnexpected('the server refused a kept workbook', body)
  }
  return failure
}

/** Posts the read workbook: the message of why the server refused it, or null when it kept it. */
async function postWorkbook(body: WorkbookPost['body']): Promise<string | null> {
  try {
    const response = await fetch('/programs/workbook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
    })
    return response.ok ? null : postError(await failureOf(response))
  } catch (failure) {
    reportUnexpected('posting a workbook failed', failure)
    return postError('connection')
  }
}

/** Reads the dropped file and keeps what it read. Null when kept (the skipped weeks are said), else why not. */
async function keepDropped(file: File): Promise<string | null> {
  let read: WorkbookRead
  try {
    read = await readWorkbookPdf(file)
  } catch (failure) {
    return readFailureMessage(failure)
  }
  if (!read.ok) return readError(read)
  const post = workbookPostOf(read)
  if (post.body.weeks.length === 0) return m.programs_workbook_error_no_week()
  const refusal = await postWorkbook(post.body)
  if (refusal) return refusal
  if (post.skipped.length > 0) toast.warning(skippedNotice(post.skipped))
  return null
}

/** Reads the dropped PDF, posts what it read, then opens the proposal. Each failure says where it happened. */
function useWorkbookDrop() {
  const [, setSearchParams] = useSearchParams()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function drop(file: File) {
    setBusy(true)
    setError(null)
    try {
      const refusal = await keepDropped(file)
      if (refusal) return setError(refusal)
      // The page's loader runs again with the param: the kept workbook, then its proposal.
      setSearchParams(params => {
        params.set(WORKBOOK_PROPOSAL_PARAM, '1')
        return params
      })
    } finally {
      setBusy(false)
    }
  }
  return { drop, busy, error }
}

function DropZone({ notice }: { notice: string | null }) {
  const input = useRef<HTMLInputElement>(null)
  const { drop, busy, error } = useWorkbookDrop()
  const pick = (files: FileList | null) => {
    const file = files?.[0]
    if (file) void drop(file)
  }

  return (
    <div className="flex flex-col gap-3">
      {notice && <Callout tone="neutral">{notice}</Callout>}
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
 * What "Edit the schedule" offers about the workbook above a midweek programme: drop the PDF, fill from the kept
 * workbook, say this week could not be read, or say this week has no programme in it. The proposal itself is drawn by
 * WorkbookProposalPanel.
 */
export function WorkbookStrip({ state }: { state: WorkbookPanelState }) {
  if (state.status === 'none') return <DropZone notice={null} />
  if (state.status === 'not-covered') {
    return (
      <DropZone notice={state.lastWeek ? m.programs_workbook_not_covered({ date: weekDay(state.lastWeek) }) : null} />
    )
  }
  if (state.status === 'unread') return <DropZone notice={m.programs_workbook_unread()} />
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
