import { SegmentedControl } from '@unitae/ui'
import type { ReactNode } from 'react'
import { type DraftTurn, moveTurn, postedRotation, previewWeeks } from '~/features/events/model/rotation-editor'
import { shiftOneTurn } from '~/features/events/model/rule-rotation'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { Button } from '~/shared/ui/button'
import { DateInput } from '~/shared/ui/DateInput'
import { Label } from '~/shared/ui/label'
import { addDays } from '~/shared/utils/calendar-day'

export type RotationMode = 'always' | 'rotation'

/** The « Toujours / À tour de rôle » switch, the same control for every value, beside its label. */
export function RotationModeControl({
  label,
  mode,
  onModeChange,
}: {
  /** The value's name, read by a screen reader as the group's name. */
  label: string
  mode: RotationMode
  onModeChange: (mode: RotationMode) => void
}) {
  return (
    <SegmentedControl<RotationMode>
      aria-label={label}
      size="sm"
      value={mode}
      onValueChange={onModeChange}
      options={[
        { value: 'always', label: m.repetitions_rotation_always() },
        { value: 'rotation', label: m.repetitions_rotation_turns() },
      ]}
    />
  )
}

/** A dash for a turn with no value to show (an unfilled turn, an empty list); not a warning. */
const EMPTY_TURN = '—'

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
  turns: DraftTurn<T>[]
  onTurnsChange: (turns: DraftTurn<T>[]) => void
  from: string
  onFromChange: (from: string) => void
  /** One turn's control: the value it holds (null while blank or removed), `onChange` sets the turn's value, and its place. */
  renderTurn: (turn: T | null, onChange: (turn: T | null) => void, index: number) => ReactNode
  /** How a value reads in the preview; null when it reads nothing. */
  labelOf: (turn: T) => string | null
  /** Another value's list, which « Décaler d’un cran » fills this one from, shifted by one turn. */
  shift?: { source: string; turns: DraftTurn<T>[] }
  /** The error its last save got. */
  error?: string
  /** Its serialised values, for the posted field: defaults to the values as they are. */
  serialize?: (turn: T) => unknown
}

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
  serialize,
}: RotatingValueProps<T>) {
  const id = `rot-${name}`
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{title}</span>
        <RotationModeControl label={title} mode={mode} onModeChange={onModeChange} />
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
        <p id={`${id}-error`} className="text-destructive m-0 text-sm">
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
  serialize,
}: Omit<RotatingValueProps<T>, 'single' | 'mode' | 'onModeChange' | 'error'> & { id: string }) {
  const posted = postedRotation(from, turns, serialize)
  const setTurn = (index: number, next: T | null) =>
    onTurnsChange(turns.map((each, i) => (i === index ? draftOfPicked(next) : each)))
  const weeks = previewWeeks({ turns, from }, today, 6)
  const missing = m.repetitions_rotation_missing()
  return (
    <div className="border-border flex flex-col gap-3 rounded-md border p-3">
      <input type="hidden" name={`${name}-rotation`} value={posted} />
      {turns.length === 0 && <p className="text-muted-foreground m-0 text-sm">{m.repetitions_rotation_empty()}</p>}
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
              <span className="text-muted-foreground w-6 shrink-0 text-right text-sm tabular-nums">{index + 1}</span>
              <div className="min-w-0 flex-1">
                {renderTurn(turn.kind === 'value' ? turn.value : null, next => setTurn(index, next), index)}
              </div>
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
            {turn.kind === 'removed' && (
              <p className="m-0 pl-8 text-sm">
                <span className="text-destructive">{missing}</span>
                <span className="text-muted-foreground block text-xs">{m.repetitions_rotation_missing_hint()}</span>
              </p>
            )}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => onTurnsChange([...turns, { kind: 'blank' }])}>
          {m.repetitions_rotation_add()}
        </Button>
        {shift != null && (
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => onTurnsChange(shiftOneTurn(shift.turns))}>
              {m.repetitions_rotation_shift()}
            </Button>
            <span className="text-muted-foreground text-xs">{m.repetitions_rotation_shift_hint()}</span>
          </>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-from`}>{m.repetitions_rotation_first()}</Label>
        <DateInput id={`${id}-from`} value={from || null} onChange={next => onFromChange(next ?? '')} />
        <p className="text-muted-foreground m-0 text-xs">{m.repetitions_rotation_first_hint()}</p>
      </div>
      {turns.length === 1 && <p className="text-muted-foreground m-0 text-sm">{m.repetitions_rotation_one_value()}</p>}
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">{m.repetitions_rotation_preview()}</span>
        <p className="text-muted-foreground m-0 text-xs">{m.repetitions_rotation_preview_body()}</p>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-muted-foreground text-left text-xs">
              <th className="py-1 pr-2 font-medium">{m.repetitions_rotation_week()}</th>
              <th className="py-1 font-medium">{title}</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map(week => (
              <tr key={week.day} className="border-border border-t">
                <td className="py-1 pr-2 whitespace-nowrap tabular-nums">{weekLabel(week.day)}</td>
                <td className="py-1">
                  <PreviewCell turn={week.turn} labelOf={labelOf} missing={missing} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** A turn as the picker sets it: a value, or a blank turn when the picker is cleared. */
function draftOfPicked<T>(value: T | null): DraftTurn<T> {
  return value == null ? { kind: 'blank' } : { kind: 'value', value }
}

/** One week of the preview: its value, « — » for a turn with none, the warning for a removed one. */
function PreviewCell<T>({
  turn,
  labelOf,
  missing,
}: {
  turn: DraftTurn<T> | null
  labelOf: (turn: T) => string | null
  missing: string
}) {
  if (turn?.kind === 'removed') return <span className="text-destructive">{missing}</span>
  if (turn?.kind === 'value') return <>{labelOf(turn.value) ?? EMPTY_TURN}</>
  return <>{EMPTY_TURN}</>
}

/** « 30 nov. – 6 déc. » for the week of a Monday, in the reader's language. */
function weekLabel(monday: string): string {
  const format = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const day = (value: string) => format.format(new Date(`${value}T12:00:00Z`))
  return `${day(monday)} – ${day(addDays(monday, 6))}`
}
