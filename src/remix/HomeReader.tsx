import { useState, type ReactNode } from "react";
import { defaultRemixView } from "./defaults";
import { RemixContext } from "./useRemix";

export default function HomeReader({ children }: { children: ReactNode }) {
  const [view] = useState(defaultRemixView);
  const [activeStar, setStar] = useState<string | null>(null);
  return (
    <RemixContext.Provider value={{
      view, activeStar, setStar, processes: [], open: false, hasEdits: false,
      replaying: false, editable: false,
    }}>
      <div className="remix-shell"><div className="remix-home-canvas">{children}</div></div>
    </RemixContext.Provider>
  );
}
