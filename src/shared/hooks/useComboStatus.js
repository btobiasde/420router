"use client";

import { useEffect, useState } from "react";

const STATUS_URL = "/api/combos/status";
const REFRESH_MS = 10000;

export default function useComboStatus(enabled = true) {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(STATUS_URL);
        const json = res.ok ? await res.json() : null;
        if (alive && json?.success) setStatus(json.data);
      } catch {
        return;
      }
    };
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [enabled]);

  return status;
}
