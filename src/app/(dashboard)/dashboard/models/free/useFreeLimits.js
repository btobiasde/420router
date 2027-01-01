"use client";

import { useCallback, useEffect, useState } from "react";
import useVisiblePolling from "@/shared/hooks/useVisiblePolling";

const URL = "/api/models/free/limits";
const REFRESH_MS = 2 * 60 * 1000;

export default function useFreeLimits() {
  const [limits, setLimits] = useState(undefined);

  const load = useCallback(async (force = false) => {
    try {
      const res = await fetch(force === true ? `${URL}?refresh=1` : URL, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error("limits");
      setLimits(body.data);
    } catch {
      setLimits((prev) => prev || null);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useVisiblePolling(load, REFRESH_MS);

  return { limits, reload: load };
}
