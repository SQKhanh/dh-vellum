"use client";

import { useEffect, useRef } from "react";
import type { AppTab } from "../CommandHeader";

export function useConsoleShortcuts(handlers: {
  onSelectTab: (tab: AppTab) => void;
  onTogglePalette: () => void;
  onToggleShortcuts: () => void;
  onEscape: () => void;
}) {
  const ref = useRef(handlers);
  ref.current = handlers;
  const gPressedAt = useRef<number>(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        ref.current.onTogglePalette();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement | null)?.isContentEditable) return;
      if (e.key === "Escape") { ref.current.onEscape(); return; }
      if (e.key === "?") { e.preventDefault(); ref.current.onToggleShortcuts(); return; }
      const k = e.key.toLowerCase();
      if (k === "g") { gPressedAt.current = Date.now(); return; }
      if (Date.now() - gPressedAt.current < 900) {
        gPressedAt.current = 0;
        const tabMap: Record<string, AppTab> = { o: "overview", t: "transfers", s: "subaccounts", i: "close", g: "governance" };
        if (tabMap[k]) { e.preventDefault(); ref.current.onSelectTab(tabMap[k]); }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
