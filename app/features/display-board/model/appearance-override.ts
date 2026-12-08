import { LAYOUT_OPTION_CHOICES } from '~/features/display-board/model/board-appearance'

const FIELDS = ['typeface', 'accent', 'layout', ...Object.keys(LAYOUT_OPTION_CHOICES)] as const

/**
 * The appearance a form shows but has not saved, read from a preview's address: `?typeface=&accent=&layout=`, and
 * each layout option by its key (see `appearanceParams`).
 * Null when the address carries none, so the saved appearance applies. Values pass through as given:
 * `parseAppearance` keeps only those the document offers.
 */
export function readAppearanceOverride(params: URLSearchParams): Record<string, string> | null {
  const override = Object.fromEntries(
    FIELDS.flatMap(field => {
      const value = params.get(field)
      return value ? [[field, value]] : []
    }),
  )
  return Object.keys(override).length > 0 ? override : null
}
