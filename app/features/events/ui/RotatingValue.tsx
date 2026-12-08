import type { ReactNode } from 'react'
import { moveTurn, postedRotation, previewWeeks } from '~/features/events/model/rotation-editor'
import { shiftOneTurn } from '~/features/events/model/rule-rotation'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { Button } from '~/shared/ui/button'
import { DateInput } from '~/shared/ui/DateInput'
import { Label } from '~/shared/ui/label'
import { addDays } from '~/shared/utils/calendar-day'

export type RotationMode = 'always' | 'rotation'

interface RotatingValueProps<T> {
  /** The field name: a rotation posts its JSON under `${name}-rotation`; « Toujours » posts the single control's own name. */
  name: string
  /** The value's label, from the data: a duty's name or a question's. */
  title: string
  today: string
  mode: RotationMode
  onModeChange: (mode: RotationMode) => void
  /** The one-value control, shown under « Toujours » only (so it posts only then). */
  single: ReactNode
  turns: (T | null)[]
  onTurnsChange: (turns: (T | null)[]) => void
  from: string
  onFromChange: (from: string) => void
  /** One turn's control; `onChange` sets that turn. */
  renderTurn: (turn: T | null, onChange: (turn: T | null) => void) => ReactNode
  /** How a turn reads in the preview; null for an empty turn (its value gone). */
  labelOf: (turn: T | null) => string | null
  /** Another value's list, which « Décaler d’un cran » fills this one from, shifted by one turn. */
  shift?: { source: string; turns: (T | null)[] }
  /** The error its last save got. */
  error?: string
  /** Its serialised turns, for the posted field: defaults to the turns as they are. */
  serialize?: (turn: T) => unknown
}

const SEGMENT =
  'h-9 px-3 text-sm border-r border-border last:border-r-0 bg-background aria-pressed:bg-muted aria-pressed:font-semibold'

/**
 * A value a repetition copies onto its events: « Toujours » (one value, the single control) or « À tour de rôle » (an
 * ordered list, one turn per calendar week, from a first day). The list is edited with its buttons, the first day
 * with a date, and the next six weeks are shown as the events will take them. Posts `${name}-rotation` as JSON only in
 * rotation mode.
 */
export function RotatingValue<T>({
  name,
  title,
  today,
  mode,
  onModeChange,
  single,
  turns,
  onTurnsChange,
  from,
  onFromChange,
  renderTurn,
  labelOf,
  shift,
  error,
  serialize = turn => turn,
}: RotatingValueProps<T>) {
  const id = `rot-${name}`
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{title}</span>
        <div className="inline-flex overflow-hidden rounded-md border border-border">
          <button
            type="button"
            className={SEGMENT}
            aria-pressed={mode === 'always'}
            onClick={() => onModeChange('always')}
          >
            {m.repetitions_rotation_always()}
          </button>
          <button
            type="button"
            className={SEGMENT}
            aria-pressed={mode === 'rotation'}
            onClick={() => onModeChange('rotation')}
          >
            {m.repetitions_rotation_turns()}
          </button>
        </div>
      </div>
      {mode === 'always' && single}
      {mode === 'rotation' && (
        <RotationBody
          id={id}
          name={name}
          title={title}
          today={today}
          turns={turns}
          onTurnsChange={onTurnsChange}
          from={from}
          onFromChange={onFromChange}
          renderTurn={renderTurn}
          labelOf={labelOf}
          shift={shift}
          serialize={serialize}
        />
      )}
      {error != null && (
        <p id={`${id}-error`} className="m-0 text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  )
}

function RotationBody<T>({
  id,
  name,
  title,
  today,
  turns,
  onTurnsChange,
  from,
  onFromChange,
  renderTurn,
  labelOf,
  shift,
  serialize = turn => turn,
}: Omit<RotatingValueProps<T>, 'single' | 'mode' | 'onModeChange' | 'error'> & { id: string }) {
  const posted = postedRotation(
    from,
    turns.map(turn => (turn == null ? null : serialize(turn))),
  )
  const setTurn = (index: number, turn: T | null) => onTurnsChange(turns.map((each, i) => (i === index ? turn : each)))
  const weeks = previewWeeks({ turns, from }, today, 6)
  const missing = m.repetitions_rotation_missing()
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-3">
      <input type="hidden" name={`${name}-rotation`} value={posted} />
      {turns.length === 0 && <p className="m-0 text-muted-foreground text-sm">{m.repetitions_rotation_empty()}</p>}
      <ol
        className="m-0 flex list-none flex-col gap-2 p-0"
        aria-label={m.repetitions_rotation_list_label({ name: title })}
      >
        {turns.map((turn, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: the turns are a positional list, rows never reorder their identity
            key={index}
            aria-label={m.repetitions_rotation_turn_label({ n: index + 1 })}
            className="flex min-w-0 flex-col gap-1"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="w-6 shrink-0 text-right text-muted-foreground text-sm tabular-nums">{index + 1}</span>
              <div className="min-w-0 flex-1">{renderTurn(turn, next => setTurn(index, next))}</div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={m.repetitions_rotation_up()}
                disabled={index === 0}
                onClick={() => onTurnsChange(moveTurn(turns, index, -1))}
              >
                ↑
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={m.repetitions_rotation_down()}
                disabled={index === turns.length - 1}
                onClick={() => onTurnsChange(moveTurn(turns, index, 1))}
              >
                ↓
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={m.repetitions_rotation_remove()}
                onClick={() => onTurnsChange(turns.filter((_, i) => i !== index))}
              >
                ×
              </Button>
            </div>
            {turn == null && (
              <p className="m-0 pl-8 text-sm">
                <span className="text-destructive">{missing}</span>
                <span className="block text-muted-foreground text-xs">{m.repetitions_rotation_missing_hint()}</span>
              </p>
            )}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => onTurnsChange([...turns, null])}>
          {m.repetitions_rotation_add()}
        </Button>
        {shift != null && (
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => onTurnsChange(shiftOneTurn(shift.turns))}>
              {m.repetitions_rotation_shift()}
            </Button>
            <span className="text-muted-foreground text-xs">
              {m.repetitions_rotation_shift_hint({ source: shift.source })}
            </span>
          </>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-from`}>{m.repetitions_rotation_first()}</Label>
        <DateInput id={`${id}-from`} value={from || null} onChange={next => onFromChange(next ?? '')} />
        <p className="m-0 text-muted-foreground text-xs">{m.repetitions_rotation_first_hint()}</p>
      </div>
      {turns.length === 1 && <p className="m-0 text-muted-foreground text-sm">{m.repetitions_rotation_one_value()}</p>}
      <div className="flex flex-col gap-1.5">
        <span className="font-medium text-sm">{m.repetitions_rotation_preview()}</span>
        <p className="m-0 text-muted-foreground text-xs">{m.repetitions_rotation_preview_body()}</p>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-left text-muted-foreground text-xs">
              <th className="py-1 pr-2 font-medium">{m.repetitions_rotation_week()}</th>
              <th className="py-1 font-medium">{title}</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map(week => {
              const label = labelOf(week.turn)
              return (
                <tr key={week.day} className="border-border border-t">
                  <td className="py-1 pr-2 whitespace-nowrap tabular-nums">{weekLabel(week.day)}</td>
                  <td className="py-1">{label ?? <span className="text-destructive">{missing}</span>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** « 30 nov. – 6 déc. » for the week of a Monday, in the reader's language. */
function weekLabel(monday: string): string {
  const format = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const day = (value: string) => format.format(new Date(`${value}T12:00:00Z`))
  return `${day(monday)} – ${day(addDays(monday, 6))}`
}
