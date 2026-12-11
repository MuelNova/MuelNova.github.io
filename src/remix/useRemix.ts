import { createContext, useContext } from "react";
import type { deriveRemix, RemixPath } from "./model";

export type Tab = "presets" | "files" | "terminal";
export type ProcStar = { pid: number; name: string };
export type RemixContextValue = {
  view: ReturnType<typeof deriveRemix>;
  activeStar: string | null;
  processes: ProcStar[];
  setStar(id: string | null): void;
} & (
  | { editable: false; open: false; replaying: false; hasEdits: false; launch?: never; writeFile?: never }
  | {
      editable: true;
      open: boolean;
      replaying: boolean;
      hasEdits: boolean;
      launch(tab?: Tab, file?: RemixPath): void;
      writeFile(path: RemixPath, text: string): void;
    }
);
export const RemixContext = createContext<RemixContextValue | null>(null);
export function useRemix() {
  const value = useContext(RemixContext);
  if (!value) throw new Error("RemixProvider is missing");
  return value;
}
