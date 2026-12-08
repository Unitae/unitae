import { boardPersonNameRuns } from '~/features/display-board/model/board-roster'
import { countPages, fewestPagesSize } from '~/features/display-board/model/sheet-fit'
import {
  AUTO_FIT_SIZES,
  ENTRY_RULE_HEIGHT,
  mastheadHeight,
  SAFE_FILL,
  sheetContentBox,
} from '~/features/display-board/model/sheet-page'
import { type TextMeasurer, type TextRun, widestWord, wrapLines } from '~/features/display-board/model/sheet-text'
import type { OrganigramHolder, OrganigramNode } from '~/shared/domain/organigram.queries'
import {
  bandEntries,
  deputiesLabel,
  groupLayout,
  type RosterBlock,
  seatLabel,
  serviceParts,
  teamsLabel,
  toLayout,
} from '~/shared/domain/organigram-layout'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// The printable organigram's text size and its rows, planned page by page: the largest size, from 12 to 9pt, that keeps
// it on the fewest pages with every name inside its column. Each row the document draws (a roster row, the committee,
// a service line, a section's heading) is measured here with the same numbers OrganigramDocument and its parts use.

export const ORGANIGRAM_ROSTER_GAP = 22
export const ORGANIGRAM_NAME_GAP = 10
export const ORGANIGRAM_CHART_GAP = 18
export const ORGANIGRAM_POST_GAP = 22
/** The line height every organigram text is set with. */
export const ORGANIGRAM_LINE = 1.3
const LINE_NAME_WIDTH = 160
const LINE_GAP = 14
const TEXT_SAFETY = 2

const PAGE = sheetContentBox('portrait')

export interface OrganigramFitInput {
  tree: OrganigramNode[]
  layout: 'leader' | 'chart'
  measurer: TextMeasurer
}

export interface OrganigramFit {
  size: number
  /** The lines every committee post's label takes, so the three names of the committee line up. */
  labelLines: number
  pages: number
  fits: boolean
}

function rosterColumnWidth(rosterCount: number): number {
  const roster = (PAGE.width - ORGANIGRAM_ROSTER_GAP * (rosterCount - 1)) / rosterCount
  return (roster - ORGANIGRAM_NAME_GAP) / 2
}

function holdersOf(nodes: OrganigramNode[]): OrganigramNode['holders'] {
  return nodes.flatMap(node => [...node.holders, ...holdersOf(node.children)])
}

function lines(runs: TextRun[], measurer: TextMeasurer, size: number, width: number): number {
  return wrapLines(runs, measurer, size, width).length
}

function nameRuns(person: OrganigramHolder): TextRun[] {
  return boardPersonNameRuns(person)
}

/** « Responsable » or « Adjoint » and the person's name, as a seat prints them. */
function seatRuns(holder: OrganigramHolder, node: OrganigramNode): TextRun[] {
  const label = seatLabel(holder, node)
  return [...(label ? [{ text: `${label} `, weight: 'regular' as const }] : []), ...nameRuns(holder)]
}

/** The height of the post's column: its label (on the reserved lines), its name, its adjoints. */
function postHeight(post: OrganigramNode, size: number, measurer: TextMeasurer, width: number, labelLines: number) {
  const titular = post.holders.find(holder => holder.kind === 'leader')
  const deputies = post.holders.filter(holder => holder.kind === 'deputy')
  const name = titular ? lines(nameRuns(titular), measurer, size, width) : 1
  const adjoints = deputies.reduce(
    (total, deputy) =>
      total + lines([{ text: `${deputiesLabel(1)} `, weight: 'regular' }, ...nameRuns(deputy)], measurer, size, width),
    0,
  )
  return (labelLines + name + adjoints) * size * ORGANIGRAM_LINE
}

function labelLinesOf(posts: OrganigramNode[], size: number, measurer: TextMeasurer, width: number): number {
  return Math.max(
    1,
    ...posts.map(post => lines([{ text: sanitizeText(post.name), weight: 'regular' }], measurer, size, width)),
  )
}

/** A service's text under its name: its people, its teams and its note, in the width the line gives them. */
function serviceBodyHeight(
  node: OrganigramNode,
  rows: OrganigramNode[] | null,
  size: number,
  measurer: TextMeasurer,
  width: number,
  stacked: boolean,
): number {
  const { holders, teams } = serviceParts(node, rows)
  const seats = stacked
    ? holders.reduce((total, holder) => total + lines(seatRuns(holder, node), measurer, size, width), 0)
    : lines(
        holders.flatMap((holder, index) => [
          ...(index > 0 ? [{ text: '     ', weight: 'regular' as const }] : []),
          ...seatRuns(holder, node),
        ]),
        measurer,
        size,
        width,
      )
  const teamLines =
    teams.length > 0
      ? lines(
          [
            {
              text: `${teamsLabel(teams.length)} ${teams.map(team => sanitizeText(team.name)).join(', ')}`,
              weight: 'regular',
            },
          ],
          measurer,
          0.95 * size,
          width,
        )
      : 0
  const note = node.note
    ? lines([{ text: sanitizeText(node.note), weight: 'regular' }], measurer, 0.95 * size, width)
    : 0
  return (
    seats * size * ORGANIGRAM_LINE + teamLines * 0.95 * size * ORGANIGRAM_LINE + note * 0.95 * size * ORGANIGRAM_LINE
  )
}

/** A service across the page: its name at the left, its people at the right, the rule and padding around. */
function lineHeight(node: OrganigramNode, rows: OrganigramNode[] | null, size: number, measurer: TextMeasurer): number {
  const bodyWidth = PAGE.width - LINE_NAME_WIDTH - LINE_GAP - TEXT_SAFETY
  const name = lines(
    [{ text: sanitizeText(node.name), weight: 'regular' }],
    measurer,
    size,
    LINE_NAME_WIDTH - TEXT_SAFETY,
  )
  const body = serviceBodyHeight(node, rows, size, measurer, bodyWidth, false)
  return Math.max(name * size * ORGANIGRAM_LINE, body) + 8 + 0.5
}

/** The rows the document draws, top to bottom, each with its height at `size`. */
function rowsAt(input: OrganigramFitInput, size: number): number[] {
  const { measurer, layout } = input
  const tree = input.tree
  const { rosters, committee, sections, legacy } = groupLayout(toLayout(tree))
  const heights: number[] = []
  const heading = 1.25 * size * ORGANIGRAM_LINE + 4

  if (rosters.length > 0) {
    const width = rosterColumnWidth(rosters.length)
    heights.push(
      Math.max(
        ...rosters.map((roster: RosterBlock) => {
          const holders = roster.node.holders
          const half = Math.ceil(holders.length / 2)
          const columns = [holders.slice(0, half), holders.slice(half)]
          const names = Math.max(
            0,
            ...columns.map(column =>
              column.reduce((total, person) => total + lines(nameRuns(person), measurer, size, width), 0),
            ),
          )
          return heading + names * size * ORGANIGRAM_LINE
        }),
      ) + 14,
    )
  }

  const postNames = new Set(layout === 'chart' && committee ? committee.posts.map(post => post.name) : [])
  if (committee) {
    const posts = committee.posts
    const width = (PAGE.width - ORGANIGRAM_POST_GAP * Math.max(0, posts.length - 1)) / Math.max(1, posts.length)
    const labelLines = labelLinesOf(posts, size, measurer, width - TEXT_SAFETY)
    if (layout === 'chart') {
      const chartWidth = (PAGE.width - ORGANIGRAM_CHART_GAP * Math.max(0, posts.length - 1)) / Math.max(1, posts.length)
      const columns = posts.map(post => {
        const branch = sections.find(section => section.under === post.name)
        const head = 6 + 2 + 1 + postHeight(post, size, measurer, chartWidth - TEXT_SAFETY, labelLines)
        const services = branch
          ? bandEntries(branch.bands).reduce(
              (total, { node, rows }) =>
                total +
                10 +
                0.5 +
                Math.max(
                  0,
                  lines([{ text: sanitizeText(node.name), weight: 'bold' }], measurer, size, chartWidth - TEXT_SAFETY),
                ) *
                  size *
                  ORGANIGRAM_LINE +
                serviceBodyHeight(node, rows, size, measurer, chartWidth - TEXT_SAFETY, true),
              0,
            )
          : 0
        return head + services
      })
      heights.push(ENTRY_RULE_HEIGHT + heading + 2 + Math.max(...columns) + 14)
    } else {
      const postColumns = posts.map(post => postHeight(post, size, measurer, width - TEXT_SAFETY, labelLines))
      heights.push(ENTRY_RULE_HEIGHT + heading + Math.max(...postColumns) + 14)
    }
  }

  for (const section of sections.filter(entry => !postNames.has(entry.under))) {
    const eyebrow = lines([{ text: section.under, weight: 'regular' }], measurer, size, PAGE.width)
    const nameLines = lines([{ text: sanitizeText(section.under), weight: 'bold' }], measurer, 1.45 * size, PAGE.width)
    const entries = bandEntries(section.bands)
    heights.push(ENTRY_RULE_HEIGHT + eyebrow * size * ORGANIGRAM_LINE + nameLines * 1.45 * size * ORGANIGRAM_LINE + 4)
    entries.forEach(({ node, rows }, index) => {
      const gap = index === entries.length - 1 ? 14 : 0
      heights.push(lineHeight(node, rows, size, measurer) + gap)
    })
  }

  for (const block of legacy) {
    if (block.kind === 'row') heights.push(lineHeight(block.node, null, size, measurer))
    else if (block.node) heights.push(lineHeight(block.node, block.rows, size, measurer))
    else for (const row of block.rows) heights.push(lineHeight(row, null, size, measurer))
  }
  return heights
}

function fitsAt(input: OrganigramFitInput, size: number): boolean {
  const { measurer } = input
  const { rosters, committee } = groupLayout(toLayout(input.tree))
  const rosterColumn = rosterColumnWidth(Math.max(1, rosters.length))
  const chartColumn = (PAGE.width - 2 * ORGANIGRAM_CHART_GAP) / 3
  const rosterNames = rosters.flatMap(roster => roster.node.holders)
  const otherNames = committee ? holdersOf([committee.node]) : []
  const names = [
    ...rosterNames.map(person => [person, rosterColumn] as const),
    ...otherNames.map(person => [person, chartColumn] as const),
  ]
  return names.every(([person, width]) =>
    boardPersonNameRuns(person).every(run => widestWord([run], measurer, size) <= width - TEXT_SAFETY),
  )
}

function planAt(input: OrganigramFitInput, size: number): OrganigramFit {
  const { posts } = { posts: groupLayout(toLayout(input.tree)).committee?.posts ?? [] }
  const width = (PAGE.width - ORGANIGRAM_POST_GAP * Math.max(0, posts.length - 1)) / Math.max(1, posts.length)
  const heights = rowsAt(input, size)
  const page = PAGE.height * SAFE_FILL
  const pages = countPages(heights, page - mastheadHeight(), page)
  const fits = fitsAt(input, size) && heights.every(height => height <= page)
  return { size, labelLines: labelLinesOf(posts, size, input.measurer, width - TEXT_SAFETY), pages, fits }
}

/** The organigram's text size and its label lines: the largest size, from 12 to 9pt, on the fewest pages. */
export function fitOrganigramSheet(input: OrganigramFitInput): OrganigramFit {
  const plans = AUTO_FIT_SIZES.map(size => planAt(input, size))
  if (!plans.some(plan => plan.fits)) return planAt(input, Math.min(...AUTO_FIT_SIZES))
  const size = fewestPagesSize(current => {
    const plan = planAt(input, current)
    return plan.fits ? plan.pages : plan.pages + 1000
  }, AUTO_FIT_SIZES)
  return planAt(input, size)
}
