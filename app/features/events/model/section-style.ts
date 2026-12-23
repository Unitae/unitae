// Official workbook section colours (they come from the section tokens of
// @unitae/tokens). Matching is by keyword so custom section wordings still map:
// "Joyaux de la parole de Dieu", "Appliquons-nous au ministère",
// "Vie chrétienne".

const SECTION_COLOR_MAP: [string, string][] = [
  ['joyaux', 'var(--color-section-treasures)'],
  ['minist', 'var(--color-section-ministry)'],
  ['chr', 'var(--color-section-living)'],
]

export function sectionColor(section: string): string {
  const lower = section.toLowerCase()
  for (const [pattern, cssVar] of SECTION_COLOR_MAP) {
    if (lower.includes(pattern)) return cssVar
  }
  return 'var(--color-muted-foreground)'
}
