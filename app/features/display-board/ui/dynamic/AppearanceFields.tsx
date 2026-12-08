import {
  BOARD_ACCENT_COLOR,
  BOARD_ACCENTS,
  BOARD_LAYOUT_OPTIONS,
  BOARD_LAYOUTS,
  BOARD_TYPEFACES,
  type BoardAccent,
  type BoardAppearance,
  type BoardLayout,
  type BoardTypeface,
  LAYOUT_OPTION_CHOICES,
  LAYOUT_OPTION_DEFAULTS,
  type LayoutOptionKey,
  layoutOptionsShownOf,
} from '~/features/display-board/model/board-appearance'
import type { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import * as m from '~/i18n/paraglide/messages'
import { Label } from '~/shared/ui/label'
import { RadioGroup, RadioGroupItem } from '~/shared/ui/radio-group'
import { BOARD_WEB_FONT_STACK } from './board-web-fonts'
import { LayoutSchematic } from './LayoutSchematic'

const TYPEFACE_NAMES: Record<BoardTypeface, string> = {
  fira: 'Fira Sans',
  atkinson: 'Atkinson Hyperlegible',
  serif: 'Source Serif',
}

const TYPEFACE_HINTS: Record<BoardTypeface, () => string> = {
  fira: m.board_appearance_typeface_fira_hint,
  atkinson: m.board_appearance_typeface_atkinson_hint,
  serif: m.board_appearance_typeface_serif_hint,
}

const ACCENT_LABELS: Record<BoardAccent, () => string> = {
  teal: m.board_appearance_accent_teal,
  blue: m.board_appearance_accent_blue,
  indigo: m.board_appearance_accent_indigo,
  plum: m.board_appearance_accent_plum,
  wine: m.board_appearance_accent_wine,
  brick: m.board_appearance_accent_brick,
  olive: m.board_appearance_accent_olive,
  slate: m.board_appearance_accent_slate,
  black: m.board_appearance_accent_black,
}

const LAYOUT_TEXT: Partial<Record<`${DynamicType}:${BoardLayout}`, [() => string, () => string]>> = {
  'publisher-groups:directory': [
    m.board_appearance_layout_groups_directory,
    m.board_appearance_layout_groups_directory_hint,
  ],
  'publisher-groups:columns': [m.board_appearance_layout_groups_columns, m.board_appearance_layout_groups_columns_hint],
  'publisher-groups:bands': [m.board_appearance_layout_groups_bands, m.board_appearance_layout_groups_bands_hint],
  'organigram:leader': [m.board_appearance_layout_organigram_leader, m.board_appearance_layout_organigram_leader_hint],
  'organigram:chart': [m.board_appearance_layout_organigram_chart, m.board_appearance_layout_organigram_chart_hint],
  'pioneers:sections': [m.board_appearance_layout_pioneers_sections, m.board_appearance_layout_pioneers_sections_hint],
  'pioneers:columns': [m.board_appearance_layout_pioneers_columns, m.board_appearance_layout_pioneers_columns_hint],
}

const OPTION_LABEL: Record<LayoutOptionKey, () => string> = {
  emptyCells: m.board_layout_empty_cells_label,
  dayColumn: m.board_layout_day_column_label,
  header: m.board_layout_header_label,
  shape: m.board_layout_shape_label,
  dateBlock: m.board_layout_date_block_label,
  dates: m.board_layout_dates_label,
}

/** Each choice of each layout option, with its hint: the curated variants of the sheet, never of its text. */
const OPTION_CHOICE: Record<LayoutOptionKey, Record<string, [() => string, () => string]>> = {
  emptyCells: {
    white: [m.board_layout_empty_cells_white, m.board_layout_empty_cells_white_hint],
    grey: [m.board_layout_empty_cells_grey, m.board_layout_empty_cells_grey_hint],
  },
  dayColumn: {
    plain: [m.board_layout_day_column_plain, m.board_layout_day_column_plain_hint],
    band: [m.board_layout_day_column_band, m.board_layout_day_column_band_hint],
  },
  header: {
    rule: [m.board_layout_header_rule, m.board_layout_header_rule_hint],
    band: [m.board_layout_header_band, m.board_layout_header_band_hint],
  },
  shape: {
    auto: [m.board_layout_shape_auto, m.board_layout_shape_auto_hint],
    headings: [m.board_layout_shape_headings, m.board_layout_shape_headings_hint],
    compact: [m.board_layout_shape_compact, m.board_layout_shape_compact_hint],
  },
  dateBlock: {
    below: [m.board_layout_date_block_below, m.board_layout_date_block_below_hint],
    left: [m.board_layout_date_block_left, m.board_layout_date_block_left_hint],
  },
  dates: {
    text: [m.board_layout_dates_text, m.board_layout_dates_text_hint],
    chips: [m.board_layout_dates_chips, m.board_layout_dates_chips_hint],
  },
}

// An option is a card; the chosen one takes the primary colour's border.
const OPTION =
  'flex cursor-pointer flex-col items-start gap-2 rounded-md border border-border p-3 font-normal transition-colors hover:bg-hover has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5'

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="col-span-full flex min-w-0 flex-col gap-2">
      <legend className="mb-2 font-medium text-sm">{label}</legend>
      {hint && <p className="-mt-1 text-muted-foreground text-sm">{hint}</p>}
      {children}
    </fieldset>
  )
}

interface AppearanceFieldsProps {
  dynamicType: DynamicType
  value: BoardAppearance
  /** Each choice as it is made, so the preview beside the form follows it. */
  onChange: (next: BoardAppearance) => void
}

/**
 * A dynamic document's typeface, accent and layout, each picked from the curated lists, as fields of
 * its form's « Apparence » section. The radio groups submit as `appearance.*`.
 */
export function AppearanceFields({ dynamicType, value, onChange }: AppearanceFieldsProps) {
  const layouts: readonly BoardLayout[] = BOARD_LAYOUTS[dynamicType]
  const set = (patch: Partial<BoardAppearance>) => onChange({ ...value, ...patch })
  const offered = BOARD_LAYOUT_OPTIONS[dynamicType] as readonly LayoutOptionKey[]
  const shown = layoutOptionsShownOf(dynamicType, value.options)

  return (
    <>
      <Field label={m.board_appearance_typeface_label()}>
        <RadioGroup
          name="appearance.typeface"
          value={value.typeface}
          onValueChange={typeface => set({ typeface: typeface as BoardTypeface })}
          className="grid gap-3 sm:grid-cols-3"
        >
          {BOARD_TYPEFACES.map(typeface => (
            <Label key={typeface} htmlFor={`appearance-typeface-${typeface}`} className={OPTION}>
              <span className="flex items-center gap-2">
                <RadioGroupItem value={typeface} id={`appearance-typeface-${typeface}`} />
                <span className="font-medium text-sm">{TYPEFACE_NAMES[typeface]}</span>
              </span>
              <span className="text-lg" style={{ fontFamily: BOARD_WEB_FONT_STACK[typeface] }}>
                <span className="text-muted-foreground">Jean </span>
                <span className="font-bold">DUPONT</span>
              </span>
              <span className="text-muted-foreground text-xs">{TYPEFACE_HINTS[typeface]()}</span>
            </Label>
          ))}
        </RadioGroup>
      </Field>

      {/* One row of swatches, the chosen one named in the label, as the board draws it. */}
      <Field
        label={`${m.board_appearance_accent_label()} · ${ACCENT_LABELS[value.accent]()}`}
        hint={m.board_appearance_accent_hint()}
      >
        <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0">
          <legend className="sr-only">{m.board_appearance_accent_label()}</legend>
          {BOARD_ACCENTS.map(accent => (
            <label key={accent} className="relative cursor-pointer" title={ACCENT_LABELS[accent]()}>
              <input
                id={`appearance-accent-${accent}`}
                type="radio"
                name="appearance.accent"
                value={accent}
                checked={value.accent === accent}
                onChange={() => set({ accent })}
                aria-label={ACCENT_LABELS[accent]()}
                className="peer sr-only"
              />
              <span
                aria-hidden="true"
                className="block size-7 rounded-full ring-1 ring-border ring-offset-2 ring-offset-background transition-shadow peer-checked:ring-2 peer-checked:ring-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring pointer-coarse:size-11"
                style={{ backgroundColor: BOARD_ACCENT_COLOR[accent] }}
              />
            </label>
          ))}
        </fieldset>
      </Field>

      {/* The layout options of this type: each a curated variant, submitted as `appearance.options.*`. */}
      {offered.map(key =>
        shown.includes(key) ? (
          <Field
            key={key}
            label={OPTION_LABEL[key]()}
            hint={key === 'dateBlock' ? m.board_layout_date_block_hint() : undefined}
          >
            <RadioGroup
              name={`appearance.options.${key}`}
              value={String(value.options[key] ?? LAYOUT_OPTION_DEFAULTS[key])}
              onValueChange={choice =>
                set({ options: { ...value.options, [key]: choice } } as Partial<BoardAppearance>)
              }
              className="grid gap-3 sm:grid-cols-3"
            >
              {LAYOUT_OPTION_CHOICES[key].map(choice => {
                const [label, hint] = OPTION_CHOICE[key][choice]
                return (
                  <Label key={choice} htmlFor={`appearance-${key}-${choice}`} className={OPTION}>
                    <span className="flex items-center gap-2">
                      <RadioGroupItem value={choice} id={`appearance-${key}-${choice}`} />
                      <span className="font-medium text-sm">{label()}</span>
                    </span>
                    <span className="text-muted-foreground text-xs">{hint()}</span>
                  </Label>
                )
              })}
            </RadioGroup>
          </Field>
        ) : (
          // Hidden, the option still submits its stored value: hiding it never resets it.
          <input
            key={key}
            type="hidden"
            name={`appearance.options.${key}`}
            value={String(value.options[key] ?? LAYOUT_OPTION_DEFAULTS[key])}
          />
        ),
      )}

      {/* The programme has a single layout: nothing to choose, but it still submits. */}
      {layouts.length > 1 ? (
        <Field label={m.board_appearance_layout_label()}>
          <RadioGroup
            name="appearance.layout"
            value={value.layout}
            onValueChange={layout => set({ layout: layout as BoardLayout })}
            className="grid gap-3 sm:grid-cols-3"
          >
            {layouts.map(layout => {
              const [label, hint] = LAYOUT_TEXT[`${dynamicType}:${layout}`] ?? [() => layout, () => '']
              return (
                <Label key={layout} htmlFor={`appearance-layout-${layout}`} className={OPTION}>
                  <span className="flex items-center gap-2">
                    <RadioGroupItem value={layout} id={`appearance-layout-${layout}`} />
                    <span className="font-medium text-sm">{label()}</span>
                  </span>
                  <span className="text-foreground/70">
                    <LayoutSchematic type={dynamicType} layout={layout} />
                  </span>
                  <span className="text-muted-foreground text-xs">{hint()}</span>
                </Label>
              )
            })}
          </RadioGroup>
        </Field>
      ) : (
        <input type="hidden" name="appearance.layout" value={layouts[0]} />
      )}
    </>
  )
}
