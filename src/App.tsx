import { lazy, Suspense } from "react";
import { Routes, Route, useLocation } from "react-router";
import { MotionProvider } from "@/components/MotionProvider";
import Home from "./pages/Home";
const KernelLab = lazy(() => import("./pages/KernelLab"));
const NovaDebugger = lazy(() => import("./pages/NovaDebugger"));

function LabRoute() {
  const { hash } = useLocation();
  return hash === "#elf" || hash === "#meteor" ? <KernelLab /> : <NovaDebugger />;
}
export default function App() {
  return (
    <MotionProvider>
      <Suspense fallback={<main className="p-8" role="status">Loading…</main>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/remix" element={<Home />} />
          <Route path="/debug" element={<NovaDebugger />} />
          <Route path="/lab" element={<LabRoute />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </Suspense>
    </MotionProvider>
  );
}
