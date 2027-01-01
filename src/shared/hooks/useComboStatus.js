"use client";

import { useEffect, useState } from "react";
import { fetchJson } from "@/shared/services/clientFetchCache";
import usePeekJson from "@/shared/hooks/usePeekJson";

export const COMBO_STATUS_URL = "/api/combos/status";
const REFRESH_MS = 5000;

export default function useComboStatus(enabled = true) {
  const peek = usePeekJson();
  const [status, setStatus] = useState(() => peek(COMBO_STATUS_URL)?.data || null);

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
      const json = await fetchJson(COMBO_STATUS_URL, { ttl: 0 });
      if (alive && json?.success) setStatus(json.data);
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
