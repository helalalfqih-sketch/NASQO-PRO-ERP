import { createContext, useContext } from "react";
import type { LiveWorkspaceState } from "../../Prototype";

export const WorkspaceContext = createContext<LiveWorkspaceState | null>(null);

export function useWorkspace(): LiveWorkspaceState {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error("useWorkspace must be used inside WorkspaceContext.Provider");
  }
  return ctx;
}
