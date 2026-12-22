"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "@/shared/services/clientFetchCache";

let cachedNames = null;
let pendingPromise = null;

function loadNames() {
  if (cachedNames) return Promise.resolve(cachedNames);
  if (!pendingPromise) {
    pendingPromise = fetchJson("/api/provider-nodes")
      .then((data) => {
        const map = {};
        for (const node of data?.nodes || []) {
          if (node?.id && node?.name) map[node.id] = node.name;
        }
        cachedNames = map;
        return map;
      })
      .catch(() => {
        cachedNames = {};
        return cachedNames;
      })
      .finally(() => {
        pendingPromise = null;
      });
  }
  return pendingPromise;
}

export default function useProviderNames() {
  const [names, setNames] = useState(() => cachedNames || {});

  useEffect(() => {
    if (cachedNames) {
      setNames(cachedNames);
      return undefined;
    }
    let cancelled = false;
    loadNames().then((map) => {
      if (!cancelled) setNames(map);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return useCallback((id) => {
    if (!id) return id;
    return names[id] || id;
  }, [names]);
}
