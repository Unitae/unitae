import { useFetcher } from 'react-router'
import * as m from '~/i18n/paraglide/messages'

/**
 * Beside a value of an event its repetition holds (spec D55, §5.6, board TourB-Repetition): « de la récurrence » while
 * it holds the repetition's, « Propre à cet évènement · revenir à … » once it holds its own, the button putting the
 * repetition's back at once (intent `revert-own`).
 */
export function OwnValueMark({ own, back, target }: { own: boolean; back: string; target: string }) {
  const fetcher = useFetcher()
  if (!own) return <span className="text-faint text-xs">{m.repetitions_own_inherited()}</span>
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 font-medium text-brand-text text-xs">
      {m.repetitions_own_value()} ·
      <button
        type="button"
        className="font-normal text-faint underline underline-offset-2 disabled:opacity-60"
        disabled={fetcher.state !== 'idle'}
        onClick={() => fetcher.submit({ intent: 'revert-own', target }, { method: 'post' })}
      >
        {back === '' ? m.repetitions_own_back_none() : m.repetitions_own_back({ value: back })}
      </button>
    </span>
  )
}
