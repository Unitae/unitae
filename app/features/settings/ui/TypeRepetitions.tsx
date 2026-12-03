import { Link } from 'react-router'
import type { KindHabit } from '~/features/events'
import { kindWhen } from '~/features/settings/ui/kind-when'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'

interface TypeRepetitionsProps {
  typeId: number
  habit: KindHabit
  kind: { wholeDays: boolean; durationDays: number }
  /** The reader opens them: « Gérer », or the type's own responsible (D56). */
  seesThem: boolean
}

/** « Récurrences » of a type in its panel: when it takes place is theirs (D58, D77), and the way to them. */
export function TypeRepetitions({ typeId, habit, kind, seesThem }: TypeRepetitionsProps) {
  const none = habit.count === 0
  return (
    <section className="flex flex-col gap-1.5" aria-labelledby="type-repetitions">
      <h3 id="type-repetitions" className="font-medium text-sm">
        {m.settings_template_repetitions()}
      </h3>
      {none ? (
        // Above its button: « Nouvelle règle de récurrence » takes most of the panel's width.
        <div className="flex flex-col items-start gap-2 text-sm">
          <p className="m-0 text-muted-foreground">{m.settings_template_repetitions_none()}</p>
          {seesThem && (
            <Button asChild size="sm" variant="outline">
              <Link to={`/programs/repetitions/new?kind=${typeId}`}>{m.repetitions_new()}</Link>
            </Button>
          )}
        </div>
      ) : (
        <div className="flex min-h-9 items-center gap-3 text-sm">
          <span className="min-w-0 flex-1 tabular-nums">{kindWhen(habit, kind)}</span>
          {seesThem && (
            <Button asChild size="sm" variant="outline">
              <Link to={`/programs/repetitions?kind=${typeId}`}>{m.settings_template_repetitions_see()}</Link>
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
