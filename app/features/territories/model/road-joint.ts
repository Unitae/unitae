import { apart, crossingOf, nearestOn, type PlanPoint, planAround } from './road-plan'
import type { ZonePoint } from './territory-zone'

// Where a road meets the edge before or after it. Each goes to the point the person placed, often a few metres past the
// junction: the two then run over each other, and the zone would cross itself there.

/** Two lines this close are the same road. */
const SAME_ROAD_METRES = 1
/** How far from the corner, along either line, the two may still overshoot: the width of a wide crossroads. */
const REACH_METRES = 60

interface Stretch {
  from: PlanPoint
  to: PlanPoint
  /** The corner's distance to the stretch's near end, along the line. */
  before: number
  /** Where the stretch stands in the line: the index of its end away from the corner. */
  far: number
}

/** The stretches of a line from its corner outwards, as far as an overshoot goes. */
function stretchesFrom(line: PlanPoint[], corner: number, step: 1 | -1): Stretch[] {
  const stretches: Stretch[] = []
  let before = 0
  for (let i = corner; line[i + step] != null && before <= REACH_METRES; i += step) {
    stretches.push({ from: line[i], to: line[i + step], before, far: i + step })
    before += apart(line[i], line[i + step])
  }
  return stretches
}

/** Where two stretches meet or come together, the furthest from the corner; null when they stay apart. */
function meetingOf(one: Stretch, other: Stretch): PlanPoint | null {
  const within = (stretch: Stretch, place: PlanPoint) =>
    stretch.before + apart(stretch.from, nearestOn(place, stretch.from, stretch.to).place) <= REACH_METRES
  const places = [
    crossingOf(one.from, one.to, other.from, other.to)?.place,
    nearestOn(one.to, other.from, other.to).away <= SAME_ROAD_METRES ? one.to : null,
    nearestOn(other.to, one.from, one.to).away <= SAME_ROAD_METRES ? other.to : null,
  ].filter(place => place != null)
  const [furthest] = places
    .filter(place => within(one, place) && within(other, place))
    .sort((a, b) => apart(other.from, b) - apart(other.from, a))
  return furthest ?? null
}

/**
 * The line without what its two halves overshoot at a corner: they join where they first meet instead. The same array
 * when nothing overshoots.
 */
export function trimJoint(line: ZonePoint[], corner: number): ZonePoint[] {
  const plan = planAround(line[corner])
  const points = line.map(plan.project)
  let best: { from: number; to: number; at: PlanPoint } | null = null
  for (const one of stretchesFrom(points, corner, -1)) {
    for (const other of stretchesFrom(points, corner, 1)) {
      const at = meetingOf(one, other)
      if (at != null && (best == null || other.far - one.far > best.to - best.from)) {
        best = { from: one.far, to: other.far, at }
      }
    }
  }
  if (best == null) return line
  const { from, to, at } = best
  const same = (index: number) => apart(points[index], at) < 1e-6
  const kept = line.slice(0, same(from) ? from : from + 1)
  // Two roads may run together further than one look reaches: again from there. Each time, the line is shorter.
  return trimJoint([...kept, plan.place(at), ...line.slice(same(to) ? to + 1 : to)], kept.length)
}
