import { z } from 'zod'
import {
  BOARD_ACCENTS,
  BOARD_LAYOUT_OPTIONS,
  BOARD_LAYOUTS,
  BOARD_TYPEFACES,
  type BoardAppearance,
  defaultAppearance,
  isBoardLayout,
  LAYOUT_OPTION_CHOICES,
  LAYOUT_OPTION_DEFAULTS,
  type LayoutOptionKey,
  type LayoutOptions,
} from '~/features/display-board/model/board-appearance'
import type { DynamicType } from '~/features/display-board/model/dynamic-document.type'

// A document's appearance as the edit form sends it and as it is stored: a few choices from the
// curated lists, never a free value. The layout is checked against the document's own type when
// it is applied, since the form only knows the union of every layout. The layout options are
// checked the same way: `appearanceFor` keeps only the ones the type offers.

const ALL_LAYOUTS = [...new Set(Object.values(BOARD_LAYOUTS).flat())] as [string, ...string[]]

const typefaceSchema = z.enum(BOARD_TYPEFACES)
const accentSchema = z.enum(BOARD_ACCENTS)

const layoutOptionsInputSchema = z
  .object({
    emptyCells: z.enum(LAYOUT_OPTION_CHOICES.emptyCells),
    dayColumn: z.enum(LAYOUT_OPTION_CHOICES.dayColumn),
    header: z.enum(LAYOUT_OPTION_CHOICES.header),
    shape: z.enum(LAYOUT_OPTION_CHOICES.shape),
    dateBlock: z.enum(LAYOUT_OPTION_CHOICES.dateBlock),
    dates: z.enum(LAYOUT_OPTION_CHOICES.dates),
  })
  .partial()

export const appearanceInputSchema = z.object({
  typeface: typefaceSchema,
  accent: accentSchema,
  layout: z.enum(ALL_LAYOUTS),
  options: layoutOptionsInputSchema.optional(),
})

export type AppearanceInput = z.infer<typeof appearanceInputSchema>

/** The options of a document of this type, taken from `source` where it reads, the default where it does not. */
function optionsFor<T extends DynamicType>(
  type: T,
  source: Partial<Record<LayoutOptionKey, unknown>>,
): LayoutOptions<T> {
  const entries = (BOARD_LAYOUT_OPTIONS[type] as readonly LayoutOptionKey[]).map(key => {
    const value = source[key]
    return [
      key,
      (LAYOUT_OPTION_CHOICES[key] as readonly unknown[]).includes(value) ? value : LAYOUT_OPTION_DEFAULTS[key],
    ]
  })
  return Object.fromEntries(entries) as LayoutOptions<T>
}

/** What to store for a document of this type: a layout it doesn't offer becomes its default, and so does an option. */
export function appearanceFor<T extends DynamicType>(type: T, input: AppearanceInput): BoardAppearance<T> {
  return {
    typeface: input.typeface,
    accent: input.accent,
    layout: isBoardLayout(type, input.layout) ? input.layout : defaultAppearance(type).layout,
    options: optionsFor(type, input.options ?? {}),
  }
}

function objectOf(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

/** The options as stored under `options`, or else as a preview address carries them: at the top level. */
function optionSource(stored: Record<string, unknown>): Partial<Record<LayoutOptionKey, unknown>> {
  const nested = objectOf(stored.options)
  return (Object.keys(nested).length > 0 ? nested : stored) as Partial<Record<LayoutOptionKey, unknown>>
}

/**
 * A stored appearance, read leniently: nothing stored means the defaults, and a choice that no
 * longer reads — a layout since withdrawn, a hand-edited archive — falls back to its own default
 * while the others keep their value. Options are read from `options` when stored there, else from
 * the top level, which is how a preview's address carries them.
 */
export function parseAppearance<T extends DynamicType>(type: T, raw: unknown): BoardAppearance<T> {
  const stored = objectOf(raw)
  const fallback = defaultAppearance(type)
  return {
    typeface: typefaceSchema.safeParse(stored.typeface).data ?? fallback.typeface,
    accent: accentSchema.safeParse(stored.accent).data ?? fallback.accent,
    layout: isBoardLayout(type, stored.layout) ? stored.layout : fallback.layout,
    options: optionsFor(type, optionSource(stored)),
  }
}
