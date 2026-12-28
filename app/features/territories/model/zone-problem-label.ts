import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { MAX_ZONE_POINTS, type ZoneProblem } from './territory-zone'

/** Why a drawn shape can't be a zone, for the person drawing it. */
export function zoneProblemLabel(problem: ZoneProblem): string {
  switch (problem) {
    case 'crosses-itself':
      return m.territory_zone_problem_crosses()
    case 'too-few-points':
      return m.territory_zone_problem_few_points()
    case 'too-many-points':
      return m.territory_zone_problem_many_points({ max: MAX_ZONE_POINTS })
    case 'no-area':
      return m.territory_zone_problem_no_area()
    case 'not-on-the-map':
      return m.territory_zone_problem_off_map()
  }
}

/** Territory numbers in a sentence ("T07 and T09"), in the reader's language. */
export function numbersList(numbers: string[]): string {
  return new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(numbers)
}
