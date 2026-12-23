"use client";

import { useEffect, useState } from "react";
import { fetchJson } from "@/shared/services/clientFetchCache";

function readRole(data) {
  const role = data?.role;
  return role === "admin" || role === "operator" ? role : "user";
}

export default function useDashboardRole() {
  const [role, setRole] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetchJson("/api/auth/status")
      .then((data) => {
        if (cancelled || !data) return;
        setRole(readRole(data));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  return role;
}
