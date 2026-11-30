import { Callout } from '@unitae/ui'
import { ChevronDown, ChevronRight, ChevronUp, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useFetcher } from 'react-router'
import type { ScheduleTemplateView } from '~/features/settings/model/schedule-template-view'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/shared/ui/dialog'
import { Switch } from '~/shared/ui/switch'

export type TemplateScheduleRow = Pick<ScheduleTemplateView, 'id' | 'title' | 'detail'> &
  // The types using it, for a template it may come to use: unnamed templates all read « Services ».
  Partial<Pick<ScheduleTemplateView, 'suggestedBy'>> & {
    /** A candidate it would refuse: unnamed beside the unnamed services template the type uses. */
    unavailable?: 'unnamed'
    /** A duties template the type uses: whether its duties are filled in the event form (D59). None for a programme. */
    inForm?: boolean
  }

// Its sort, and for a template it may come to use the types using it: no responsible nor contents (user, 2026-11-30).
const rowLine = (row: TemplateScheduleRow) => [row.detail, row.suggestedBy].filter(Boolean).join(' · ')

/**
 * The schedule templates a meeting type uses (« TourA-Reglages-Types »'s « Plannings »), in their order. Whoever may
 * edit the type (a templates' manager, or the type's own responsible, D70) adds one (« Utiliser un modèle »: one
 * programme, any duties templates, each a schedule of its own on new meetings), removes one and moves it up or down.
 * A manager also opens each in « Modèles de planning », where its parts or services are set; the type's responsible,
 * who cannot open that page, is told whom to ask.
 */
export function TemplateSchedules({
  typeId,
  rows,
  candidates,
  editable,
  manager,
}: {
  /** The type whose templates these are: the list's action writes it (6b-2b). */
  typeId: number
  rows: TemplateScheduleRow[]
  /** The templates it may come to use: a programme one while it uses none, every duties template it does not use. */
  candidates: TemplateScheduleRow[] | null
  editable: boolean
  /** A templates' manager, who opens « Modèles de planning »; otherwise the type's own responsible. */
  manager: boolean
}) {
  const fetcher = useFetcher<{ status?: string; error?: Record<string, string[]> }>()
  const [picking, setPicking] = useState(false)
  const busy = fetcher.state !== 'idle'
  // A switch saves on its own (InFormSwitch) and its refusal reads here too: whichever was asked last speaks, a switch
  // clearing the list's refusal and the list a switch's.
  const [switchRefusal, setSwitchRefusal] = useState<string>()
  const [lastAsked, setLastAsked] = useState<'list' | 'switch'>('list')
  const listRefusal = fetcher.state === 'idle' ? fetcher.data?.error?.['']?.join(' ') : undefined
  const refusal = lastAsked === 'list' ? listRefusal : switchRefusal
  const onSwitch = useCallback((message: string | undefined) => {
    setLastAsked('switch')
    setSwitchRefusal(message)
  }, [])
  // The button pressed is gone or drawn again once the answer is back: focus goes to the list, not the page's body.
  const list = useRef<HTMLElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const picked = useRef(false)
  const refocus = useRef(false)
  useEffect(() => {
    if (fetcher.state !== 'idle' || !refocus.current) return
    refocus.current = false
    list.current?.focus()
  }, [fetcher.state])
  const submit = (intent: string, ids: number[], extra: Record<string, string> = {}) => {
    refocus.current = intent !== 'use-schedule-template'
    setLastAsked('list')
    const form = new FormData()
    form.set('intent', intent)
    form.set('typeId', String(typeId))
    for (const id of ids) form.append('scheduleTemplateId', String(id))
    for (const [name, value] of Object.entries(extra)) form.set(name, value)
    fetcher.submit(form, { method: 'post' })
  }
  const move = (from: number, to: number) => {
    const ids = rows.map(row => row.id)
    const [moved] = ids.splice(from, 1)
    ids.splice(to, 0, moved)
    submit('order-schedule-templates', ids)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="font-medium text-sm">{m.settings_template_schedules_title()}</h3>
        <p className="text-faint text-xs">
          {manager ? m.settings_template_schedules_hint() : m.settings_template_schedules_hint_responsible()}
        </p>
      </div>
      {refusal && <Callout tone="danger" role="alert" title={refusal} />}
      <section
        ref={list}
        tabIndex={-1}
        aria-label={m.settings_template_schedules_title()}
        className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">{m.settings_template_schedules_empty()}</p>
        ) : (
          <ul className="flex flex-col rounded-md border border-border">
            {rows.map((row, index) => (
              <li key={row.id} className="flex items-center gap-1 border-border border-b pr-1.5 last:border-b-0">
                {manager ? (
                  <Link
                    to={`/settings/schedule-templates?template=${row.id}`}
                    data-schedule-template-id={row.id}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm outline-none transition-colors duration-(--u-duration-fast) hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <RowText row={row} />
                    {!editable && <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-faint" />}
                  </Link>
                ) : (
                  <div
                    data-schedule-template-id={row.id}
                    className="flex min-h-11 min-w-0 flex-1 items-center px-2.5 py-1.5 text-sm"
                  >
                    <RowText row={row} />
                  </div>
                )}
                {row.inForm != null && (
                  <InFormSwitch row={row} typeId={typeId} editable={editable} onRefused={onSwitch} />
                )}
                {editable && (
                  <>
                    {rows.length > 1 && (
                      <>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={busy || index === 0}
                          aria-label={m.settings_template_schedules_up({ name: row.title })}
                          onClick={() => move(index, index - 1)}
                        >
                          <ChevronUp />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={busy || index === rows.length - 1}
                          aria-label={m.settings_template_schedules_down({ name: row.title })}
                          onClick={() => move(index, index + 1)}
                        >
                          <ChevronDown />
                        </Button>
                      </>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      aria-label={m.settings_template_schedules_remove({ name: row.title })}
                      onClick={() => submit('stop-schedule-template', [row.id])}
                    >
                      <X />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {editable && candidates != null && (
        <Button
          ref={opener}
          variant="ghost"
          size="sm"
          className="self-start"
          disabled={busy}
          onClick={() => setPicking(true)}
        >
          <Plus />
          {m.settings_template_schedules_use()}
        </Button>
      )}
      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent
          className="sm:max-w-md"
          // Opened from state, with no trigger to go back to: a pick lands in the list, a cancel on its button.
          onCloseAutoFocus={event => {
            event.preventDefault()
            ;(picked.current ? list.current : opener.current)?.focus()
            picked.current = false
          }}
        >
          <DialogHeader>
            <DialogTitle>{m.settings_template_schedules_use_title()}</DialogTitle>
            <DialogDescription>{m.settings_template_schedules_use_hint()}</DialogDescription>
          </DialogHeader>
          {candidates == null || candidates.length === 0 ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-muted-foreground text-sm">
                {manager
                  ? m.settings_template_schedules_use_empty()
                  : m.settings_template_schedules_use_empty_responsible()}
              </p>
              {manager && (
                <Button variant="outline" size="sm" asChild>
                  <Link to="/settings/schedule-templates">{m.settings_template_schedules_use_open()}</Link>
                </Button>
              )}
            </div>
          ) : (
            <ul className="flex flex-col rounded-md border border-border">
              {candidates.map(row => (
                <li key={row.id} className="border-border border-b last:border-b-0">
                  <button
                    type="button"
                    data-schedule-template-id={row.id}
                    disabled={busy || row.unavailable != null}
                    onClick={() => {
                      picked.current = true
                      submit('use-schedule-template', [row.id])
                      setPicking(false)
                    }}
                    className="flex min-h-11 w-full flex-col items-start rounded-md px-2.5 py-1.5 text-left text-sm outline-none transition-colors duration-(--u-duration-fast) hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                  >
                    <span className="font-medium">{row.title}</span>
                    <span className="text-faint text-xs">{rowLine(row)}</span>
                    {/* Under its line, whose type tells two unnamed templates apart: the one to go and name. */}
                    {row.unavailable === 'unnamed' && (
                      <span className="text-muted-foreground text-xs">
                        {manager
                          ? m.settings_template_schedules_unnamed_hint()
                          : m.settings_template_schedules_unnamed_hint_responsible()}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {/* Every one greyed: where they are named is one click away, as when there is none. */}
          {manager &&
            candidates != null &&
            candidates.length > 0 &&
            candidates.every(row => row.unavailable != null) && (
              <Button variant="outline" size="sm" className="self-start" asChild>
                <Link to="/settings/schedule-templates">{m.settings_template_schedules_use_open()}</Link>
              </Button>
            )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function RowText({ row }: { row: TemplateScheduleRow }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="font-medium">{row.title}</span>
      <span className="text-faint text-xs">{rowLine(row)}</span>
    </span>
  )
}

/**
 * « Dans le formulaire » (D59), saved at once by its own fetcher: it shows the value asked while saving and is never
 * disabled meanwhile, like « Afficher l’assistance »; several switches save side by side. A reader who may not change
 * the type sees it read-only.
 */
function InFormSwitch({
  row,
  typeId,
  editable,
  onRefused,
}: {
  row: TemplateScheduleRow
  typeId: number
  editable: boolean
  onRefused: (message: string | undefined) => void
}) {
  const fetcher = useFetcher<{ error?: Record<string, string[]> }>()
  const asked = fetcher.formData?.get('inForm')
  const refusal = fetcher.state === 'idle' ? fetcher.data?.error?.['']?.join(' ') : undefined
  useEffect(() => {
    if (refusal) onRefused(refusal)
  }, [refusal, onRefused])
  const id = `in-form-${row.id}`
  return (
    <label htmlFor={id} className="flex min-h-11 shrink-0 items-center gap-2 px-1.5 text-faint text-xs">
      <span aria-hidden="true">{m.settings_template_schedules_in_form()}</span>
      <Switch
        id={id}
        checked={asked != null ? asked === 'true' : row.inForm === true}
        disabled={!editable}
        aria-label={m.settings_template_schedules_in_form_label({ name: row.title })}
        onCheckedChange={inForm => {
          onRefused(undefined)
          fetcher.submit(
            {
              intent: 'in-form-schedule-template',
              typeId: String(typeId),
              scheduleTemplateId: String(row.id),
              inForm: String(inForm),
            },
            { method: 'post' },
          )
        }}
      />
    </label>
  )
}
