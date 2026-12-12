import { useMemo, useState, type ReactNode } from "react";
import { defaultRemixView } from "./defaults";
import { RemixContext, type RemixContextValue } from "./useRemix";

export default function HomeReader({ children }: { children: ReactNode }) {
  const [view] = useState(defaultRemixView);
  const [activeStar, setStar] = useState<string | null>(null);
  const value = useMemo<RemixContextValue>(() => ({
    view, activeStar, setStar, processes: [], open: false, hasEdits: false,
    replaying: false, editable: false,
  }), [view, activeStar]);
  return (
    <RemixContext.Provider value={value}>
      <div className="remix-shell"><div className="remix-home-canvas">{children}</div></div>
    </RemixContext.Provider>
  );
}
