"use client";

import { useEffect, useRef } from "react";

const HIGHLIGHT_MS = 2000;
const TARGET_TIMEOUT_MS = 1500;
const RETRY_MS = 50;

export function useHashTarget(ready) {
  const cleanupRef = useRef(() => {});

  useEffect(() => {
    if (!ready) return undefined;
    let cancelled = false;
    let timer = 0;

    const clear = () => {
      cleanupRef.current();
      cleanupRef.current = () => {};
    };

    const run = () => {
      clear();
      const raw = window.location.hash.replace(/^#/, "");
      if (!raw) return;
      let id = raw;
      try {
        id = decodeURIComponent(raw);
      } catch {
        id = raw;
      }
      if (!id) return;
      const started = Date.now();

      const find = () => {
        if (cancelled) return;
        let target = null;
        try {
          target = document.getElementById(id);
        } catch {
          target = null;
        }
        if (!target) {
          if (Date.now() - started < TARGET_TIMEOUT_MS) timer = window.setTimeout(find, RETRY_MS);
          return;
        }
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
        try {
          target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
        } catch {
          return;
        }
        if (reduce) return;
        target.classList.add("outline", "outline-1", "outline-w-70");
        const release = () => target.classList.remove("outline", "outline-1", "outline-w-70");
        const hideTimer = window.setTimeout(release, HIGHLIGHT_MS);
        cleanupRef.current = () => {
          window.clearTimeout(hideTimer);
          release();
        };
      };

      find();
    };

    run();
    window.addEventListener("hashchange", run);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("hashchange", run);
      clear();
    };
  }, [ready]);
}
