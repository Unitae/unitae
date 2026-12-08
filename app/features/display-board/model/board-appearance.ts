import { DynamicType } from './dynamic-document.type'

// How a board document looks, on the board and on paper: a typeface, an accent and a layout,
// each from a short list checked on paper. Nothing else about a document is themable, so every
// combination stays legible pinned up a metre away and printed in black and white.

export const BOARD_TYPEFACES = ['fira', 'atkinson', 'serif'] as const
export type BoardTypeface = (typeof BOARD_TYPEFACES)[number]

export const BOARD_TYPEFACE_FAMILY: Record<BoardTypeface, string> = {
  fira: 'Fira Sans',
  atkinson: 'Atkinson Hyperlegible',
  serif: 'Source Serif 4',
}

// Each accent reads at 4.5:1 or better on white and still prints lighter than the black text on
// an office printer, so a label stays a label.
export const BOARD_ACCENTS = ['teal', 'blue', 'indigo', 'plum', 'wine', 'brick', 'olive', 'slate', 'black'] as const
export type BoardAccent = (typeof BOARD_ACCENTS)[number]

export const BOARD_ACCENT_COLOR: Record<BoardAccent, string> = {
  teal: '#0f766e',
  blue: '#1d4ed8',
  indigo: '#4338ca',
  plum: '#86198f',
  wine: '#9f1239',
  brick: '#b23c17',
  olive: '#4d6b12',
  slate: '#475569',
  black: '#000000',
}

/** The layouts each document offers, its default first. */
export const BOARD_LAYOUTS = {
  [DynamicType.PublisherGroups]: ['directory', 'columns', 'bands'],
  [DynamicType.Organigram]: ['leader', 'chart'],
  [DynamicType.Pioneers]: ['sections', 'columns'],
  [DynamicType.Programme]: ['list'],
  [DynamicType.EventsList]: ['list'],
  [DynamicType.Table]: ['table'],
  [DynamicType.Week]: ['grid'],
} as const satisfies Record<DynamicType, readonly string[]>

export type BoardLayout<T extends DynamicType = DynamicType> = (typeof BOARD_LAYOUTS)[T][number]

// Layout options: curated variants of how a sheet is arranged, never of what it says. Each option is
// stored under `options` in the appearance, and a document keeps only the ones its type offers. The
// sheets read them as they are added; a missing or unknown value reads as its default.

/** Every layout option, with the values it may take. The first value of each list is not its default. */
export const LAYOUT_OPTION_CHOICES = {
  emptyCells: ['white', 'grey'],
  dayColumn: ['plain', 'band'],
  header: ['rule', 'band'],
  shape: ['auto', 'headings', 'compact'],
  dateBlock: ['below', 'left'],
  dates: ['text', 'chips'],
} as const

export type LayoutOptionKey = keyof typeof LAYOUT_OPTION_CHOICES
export type LayoutOptionValue<K extends LayoutOptionKey = LayoutOptionKey> = (typeof LAYOUT_OPTION_CHOICES)[K][number]

export const LAYOUT_OPTION_DEFAULTS: { [K in LayoutOptionKey]: LayoutOptionValue<K> } = {
  emptyCells: 'white',
  dayColumn: 'plain',
  header: 'rule',
  shape: 'auto',
  dateBlock: 'below',
  dates: 'text',
}

/** The layout options each document type offers, in the order its form shows them. */
export const BOARD_LAYOUT_OPTIONS = {
  [DynamicType.PublisherGroups]: [],
  [DynamicType.Organigram]: [],
  [DynamicType.Pioneers]: [],
  [DynamicType.Programme]: [],
  [DynamicType.EventsList]: ['shape', 'dateBlock'],
  [DynamicType.Table]: ['dates'],
  [DynamicType.Week]: ['emptyCells', 'dayColumn', 'header'],
} as const satisfies Record<DynamicType, readonly LayoutOptionKey[]>

/**
 * The options a document of type `T` carries: exactly those its type offers. For the type as a whole (a sheet that
 * does not know which), each may be missing: read it with its default, `LAYOUT_OPTION_DEFAULTS`.
 */
export type LayoutOptions<T extends DynamicType = DynamicType> = DynamicType extends T
  ? Partial<{ [K in LayoutOptionKey]: LayoutOptionValue<K> }>
  : { [K in (typeof BOARD_LAYOUT_OPTIONS)[T][number]]: LayoutOptionValue<K> }

export interface BoardAppearance<T extends DynamicType = DynamicType> {
  typeface: BoardTypeface
  accent: BoardAccent
  layout: BoardLayout<T>
  options: LayoutOptions<T>
}

/**
 * The appearance a document reads with when its stored one leaves a choice out: Fira Sans, the
 * typeface every document had before it could be chosen. Read only, never the default of a new document.
 */
export function defaultAppearance<T extends DynamicType>(type: T): BoardAppearance<T> {
  return { typeface: 'fira', accent: 'teal', layout: BOARD_LAYOUTS[type][0], options: defaultLayoutOptions(type) }
}

/** The appearance a new document starts from: Atkinson Hyperlegible, which reads best at a distance. */
export function newDocumentAppearance<T extends DynamicType>(type: T): BoardAppearance<T> {
  return { ...defaultAppearance(type), typeface: 'atkinson' }
}

export function defaultLayoutOptions<T extends DynamicType>(type: T): LayoutOptions<T> {
  const entries = (BOARD_LAYOUT_OPTIONS[type] as readonly LayoutOptionKey[]).map(key => [
    key,
    LAYOUT_OPTION_DEFAULTS[key],
  ])
  return Object.fromEntries(entries) as LayoutOptions<T>
}

export function isBoardLayout<T extends DynamicType>(type: T, layout: unknown): layout is BoardLayout<T> {
  return (BOARD_LAYOUTS[type] as readonly unknown[]).includes(layout)
}

/** Whether a value is one of the choices of a layout option. */
export function isLayoutOptionValue<K extends LayoutOptionKey>(key: K, value: unknown): value is LayoutOptionValue<K> {
  return (LAYOUT_OPTION_CHOICES[key] as readonly unknown[]).includes(value)
}

/**
 * The appearance as flat query parameters, for a preview's address: `typeface`, `accent`, `layout`, then each
 * layout option of its type by its key. Read back by `readAppearanceOverride`.
 */
/**
 * The layout options a form shows for a document of this type with these stored options. The date block only
 * applies to the large headings of an events list, so a compact list does not show it; a hidden option keeps its
 * stored value, which the form still submits.
 */
export function layoutOptionsShownOf(
  type: DynamicType,
  options: Partial<Record<LayoutOptionKey, unknown>>,
): LayoutOptionKey[] {
  const shape = isLayoutOptionValue('shape', options.shape) ? options.shape : LAYOUT_OPTION_DEFAULTS.shape
  return (BOARD_LAYOUT_OPTIONS[type] as readonly LayoutOptionKey[]).filter(
    key => !(key === 'dateBlock' && shape === 'compact'),
  )
}

export function appearanceParams(appearance: BoardAppearance): Record<string, string> {
  const options = Object.entries(appearance.options as Record<string, string>)
  return {
    typeface: appearance.typeface,
    accent: appearance.accent,
    layout: appearance.layout,
    ...Object.fromEntries(options),
  }
}
