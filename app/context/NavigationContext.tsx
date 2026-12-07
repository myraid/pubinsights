"use client"

import { createContext, useContext } from "react"

/** Lets one section hand off to Book Writer with a project already chosen. */
export interface Navigation {
  /** Switch to Book Writer and open this project's manuscript. */
  openInBookWriter: (projectId: string) => void
  /** The project Book Writer should open next, if any. */
  pendingWriterProjectId: string | null
  /** Book Writer calls this once it has opened the project. */
  clearPendingWriterProject: () => void
}

export const NavigationContext = createContext<Navigation>({
  openInBookWriter: () => {},
  pendingWriterProjectId: null,
  clearPendingWriterProject: () => {},
})

export const useNavigation = () => useContext(NavigationContext)
