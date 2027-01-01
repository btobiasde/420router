"use client";

import { useCallback, useEffect, useState } from "react";
import { primeJson } from "@/shared/services/clientFetchCache";
import usePeekJson from "@/shared/hooks/usePeekJson";

const REFRESH_MS = 60 * 1000;
const USAGE_URL = "/api/limits/usage";
const EMPTY = { providers: {}, rules: [], speed: {} };

export default function useLimitUsage() {
  const peek = usePeekJson();
  const [data, setData] = useState(() => peek(USAGE_URL) || EMPTY);
  const [status, setStatus] = useState(() => (peek(USAGE_URL) ? "ready" : "loading"));

  const reload = useCallback(async () => {
    try {
      const response = await fetch(USAGE_URL);
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(body.message);
      primeJson(USAGE_URL, body.data);
      setData(body.data);
      setStatus("ready");
    } catch {
      setStatus((current) => (current === "ready" ? current : "error"));
    }
  }, []);

  useEffect(() => {
    reload();
    const timer = setInterval(() => { if (!document.hidden) reload(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);

  return { ...data, status, reload };
}
