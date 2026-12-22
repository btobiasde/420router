"use client";

import { useEffect } from "react";

export default function useVisiblePolling(callback, intervalMs, enabled = true) {
  useEffect(() => {
    if (!enabled) return undefined;
    const run = () => { if (!document.hidden) callback(); };
    const timer = setInterval(run, intervalMs);
    document.addEventListener("visibilitychange", run);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [callback, intervalMs, enabled]);
}
