"use client";

import { useEffect, useState } from "react";
import { fetchJson } from "@/shared/services/clientFetchCache";
import usePeekJson from "@/shared/hooks/usePeekJson";

const STATUS_URL = "/api/auth/status";

function readRole(data) {
  const role = data?.role;
  return role === "admin" || role === "operator" ? role : "user";
}

export default function useDashboardRole() {
  const peek = usePeekJson();
  const [role, setRole] = useState(() => { const known = peek(STATUS_URL); return known ? readRole(known) : ""; });

  useEffect(() => {
    let cancelled = false;
    fetchJson(STATUS_URL)
      .then((data) => {
        if (cancelled || !data) return;
        setRole(readRole(data));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  return role;
}
