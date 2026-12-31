import type { BoardTypeface } from '~/features/display-board/model/board-appearance'
import boardWebFonts from './board-web-fonts.css?url'

// The board documents' typefaces on screen, served by the instance like the rest of the app's type. Only the pages that
// show a document load the stylesheet, and a browser only downloads a face it uses.

export const BOARD_WEB_FONTS_HREF = boardWebFonts

export const BOARD_WEB_FONT_STACK: Record<BoardTypeface, string> = {
  fira: '"Fira Sans", ui-sans-serif, sans-serif',
  atkinson: '"Atkinson Hyperlegible", ui-sans-serif, sans-serif',
  serif: '"Source Serif 4", Georgia, ui-serif, serif',
}
