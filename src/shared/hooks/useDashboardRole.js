"use client";

import { useEffect, useState } from "react";
import { fetchJson, peekJson } from "@/shared/services/clientFetchCache";

const STATUS_URL = "/api/auth/status";

function readRole(data) {
  const role = data?.role;
  return role === "admin" || role === "operator" ? role : "user";
}

export default function useDashboardRole() {
  const [role, setRole] = useState(() => { const known = peekJson(STATUS_URL); return known ? readRole(known) : ""; });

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
