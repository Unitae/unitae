import { createContext, type ReactNode, useContext } from 'react'

interface Shell {
  /** Opens the command palette. */
  openSearch: () => void
  /** The notifications' bell, at the far right of a page's top bar; drawn by the layout, which owns its state. */
  bell?: ReactNode
}

const ShellContext = createContext<Shell | null>(null)

export const ShellProvider = ShellContext.Provider

/** What the app shell lets a page's chrome do, or null when rendered outside it. */
export function useShell(): Shell | null {
  return useContext(ShellContext)
}
