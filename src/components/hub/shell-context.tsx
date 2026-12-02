"use client";

import { createContext, useContext, type ReactNode } from "react";

/** True below the signed-in sidebar shell. Pages that draw their own top bar (AdsNav) draw nothing there: one menu per screen. */
export const InShellContext = createContext(false);

export const useInShell = () => useContext(InShellContext);

/** Renders its children only when NOT inside the signed-in shell. */
export function HideInShell({ children }: { children: ReactNode }) {
  return useInShell() ? null : <>{children}</>;
}
