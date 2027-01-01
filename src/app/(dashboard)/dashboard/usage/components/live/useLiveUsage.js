"use client";

import { AI_PROVIDERS } from "@/shared/constants/providers";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

function isFiniteNumber(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function trimFixed1(n) {
  return n.toFixed(1).replace(/\.0$/, "");
}

export function fmtInt(n) {
  if (!isFiniteNumber(n)) return "-";
  return Math.round(n).toLocaleString("en-US");
}

export function fmtTok(n) {
  if (!isFiniteNumber(n)) return "-";
  if (n >= 1e6) return `${trimFixed1(n / 1e6)}M`;
  if (n >= 1000) return `${trimFixed1(n / 1000)}k`;
  return fmtInt(n);
}

export function fmtPct(rate01, digits = 0) {
  if (!isFiniteNumber(rate01)) return "-";
  return `${(rate01 * 100).toFixed(digits)}%`;
}

export function fmtDeltaPct(p) {
  if (!isFiniteNumber(p)) return "-";
  const sign = p > 0.05 ? "+" : "";
  const rounded = Math.round(p) || 0;
  return `${sign}${rounded}%`;
}

export function fmtMs(ms) {
  if (!isFiniteNumber(ms)) return "-";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60000) return `${trimFixed1(ms / 1000)} s`;
  return `${trimFixed1(ms / 60000)} min`;
}

export function fmtMoney(n) {
  if (!isFiniteNumber(n)) return "-";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs < 0.01) {
    const trimmed = abs.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
    return `${sign}$${trimmed || "0"}`;
  }
  if (abs < 10) return `${sign}$${abs.toFixed(2)}`;
  return `${sign}$${Math.round(abs).toLocaleString("en-US")}`;
}

export function fmtAgo(tsMs, nowMs) {
  if (!isFiniteNumber(tsMs)) return "-";
  const now = isFiniteNumber(nowMs) ? nowMs : Date.now();
  const diff = now - tsMs;
  if (diff < 5000) return "just now";
  if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  return `${Math.floor(diff / 3600000)}h ago`;
}

export function fmtClock(iso) {
  if (iso === null || iso === undefined || iso === "") return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function fmtReset(iso, nowMs = Date.now()) {
  const at = Date.parse(iso || "");
  if (!Number.isFinite(at)) return "-";
  const clock = { hour: "2-digit", minute: "2-digit" };
  if (at - nowMs < 24 * 60 * 60 * 1000) return new Date(at).toLocaleTimeString("en-GB", clock);
  return new Date(at).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", ...clock });
}

const PROVIDER_ID_PREFIXES = [
  ["openai-compatible-", "OpenAI-compatible"],
  ["anthropic-compatible-", "Anthropic-compatible"],
  ["custom-embedding-", "Custom embedding"],
];

export function providerDisplayName(provider, providerName) {
  if (!provider) return "-";
  const resolved = typeof providerName === "function" ? providerName(provider) : provider;
  if (resolved && resolved !== provider) return resolved;
  const id = String(provider);
  for (const [prefix, label] of PROVIDER_ID_PREFIXES) {
    if (id.startsWith(prefix)) return label;
  }
  return AI_PROVIDERS[id]?.name || id;
}

export function fmtRate(n, digits = 1) {
  if (!isFiniteNumber(n)) return "-";
  if (Math.abs(n) >= 100) return fmtInt(n);
  return n.toFixed(digits).replace(/\.0$/, "");
}

export function sortNum(a, b) {
  const an = isFiniteNumber(a) ? a : null;
  const bn = isFiniteNumber(b) ? b : null;
  if (an === null && bn === null) return 0;
  if (an === null) return 1;
  if (bn === null) return -1;
  return an - bn;
}

export function compareValues(a, b) {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

export const MODEL_COLORS = ["var(--color-foreground)", "var(--color-series-2, oklch(74.6% 0.153 232.66))", "var(--color-series-1, #34e3a0)", "var(--color-warning)", "var(--color-danger)", "var(--color-series-3, oklch(74.6% 0.131 275))"];

export const OTHER_KEY = "__other";
export const OTHER_LABEL = "Other";
export const OTHER_COLOR = "var(--color-faint)";

export function modelColorAt(index) {
  return isFiniteNumber(index) && index >= 0 && index < MODEL_COLORS.length ? MODEL_COLORS[index] : OTHER_COLOR;
}

export function modelColorForKey(key, index) {
  return key === OTHER_KEY ? OTHER_COLOR : modelColorAt(index);
}

export function modelKeyLabel(key) {
  return key === OTHER_KEY ? OTHER_LABEL : key;
}

export const TOOLTIP_STYLE = {
  backgroundColor: "var(--color-page)",
  border: "1px solid var(--color-border)",
  borderRadius: "8px",
  fontSize: "12px",
};

export const AXIS_TICK = { fontSize: 10, fill: "currentColor", fillOpacity: 0.5 };

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(mq.matches);
    onChange();
    if (typeof mq.addEventListener === "function") mq.addEventListener("change", onChange);
    else if (typeof mq.addListener === "function") mq.addListener(onChange);
    return () => {
      if (typeof mq.removeEventListener === "function") mq.removeEventListener("change", onChange);
      else if (typeof mq.removeListener === "function") mq.removeListener(onChange);
    };
  }, []);
  return reduced;
}

export const useprefersReducedMotion = usePrefersReducedMotion;

function signalWithTimeout(controller, ms) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    if (typeof AbortSignal.any === "function") return AbortSignal.any([controller.signal, AbortSignal.timeout(ms)]);
    return AbortSignal.timeout(ms);
  }
  return controller.signal;
}

export function useTweenedNumber(value, duration = 450) {
  const initial = isFiniteNumber(value) ? value : 0;
  const [display, setDisplay] = useState(initial);
  const displayRef = useRef(initial);
  const rafRef = useRef(null);
  const hasFiniteRef = useRef(isFiniteNumber(value));

  useEffect(() => {
    if (!isFiniteNumber(value)) return undefined;
    const target = value;
    if (!hasFiniteRef.current) {
      hasFiniteRef.current = true;
      displayRef.current = target;
      setDisplay(target);
      return undefined;
    }
    const from = displayRef.current;
    if (from === target) return undefined;
    if (Math.abs(target - from) < 0.5) {
      displayRef.current = target;
      setDisplay(target);
      return undefined;
    }
    if (typeof window === "undefined" || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
      displayRef.current = target;
      setDisplay(target);
      return undefined;
    }
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    const start = performance.now();
    const tick = (t) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - (1 - p) ** 3;
      const current = from + (target - from) * eased;
      displayRef.current = current;
      setDisplay(current);
      rafRef.current = p < 1 ? requestAnimationFrame(tick) : null;
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [value, duration]);

  return display;
}

export function useLiveUsage({ minutes, connectionId, paused } = {}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastSuccessAt, setLastSuccessAt] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [limitsById, setLimitsById] = useState({});
  const [limitsLoading, setLimitsLoading] = useState(true);
  const mountedRef = useRef(false);
  const failuresRef = useRef(0);
  const refetchRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      if (!mountedRef.current || paused) return;
      if (typeof document !== "undefined" && document.hidden) return;
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [paused]);

  useEffect(() => {
    let cancelled = false;
    let timer = null;
    let controller = null;

    const doFetch = async () => {
      if (controller) controller.abort();
      controller = new AbortController();
      const qs = new URLSearchParams();
      qs.set("minutes", String(minutes ?? 60));
      if (connectionId) qs.set("connectionId", connectionId);
      try {
        const res = await fetch(`/api/sessions/live?${qs.toString()}`, {
          signal: signalWithTimeout(controller, 15000),
          headers: { Accept: "application/json" },
        });
        if (!res.ok) throw new Error(`HTTP_${res.status}`);
        const body = await res.json();
        if (body && body.success === false) throw new Error("request_failed");
        const payload = body && body.data !== undefined ? body.data : body;
        if (cancelled || !mountedRef.current) return;
        failuresRef.current = 0;
        setData(payload);
        setError(null);
        setLoading(false);
        setLastSuccessAt(Date.now());
      } catch (err) {
        if (err && err.name === "AbortError") return;
        if (cancelled || !mountedRef.current) return;
        failuresRef.current += 1;
        setError(err && typeof err.message === "string" && err.message.startsWith("HTTP_") ? err.message : "network_error");
        setLoading(false);
      }
    };

    const schedule = () => {
      if (cancelled || paused) return;
      if (timer) clearTimeout(timer);
      const delay = Math.min(60000, 5000 * 2 ** failuresRef.current);
      timer = setTimeout(async () => {
        if (cancelled) return;
        if (typeof document !== "undefined" && document.hidden) {
          schedule();
          return;
        }
        await doFetch();
        schedule();
      }, delay);
    };

    refetchRef.current = async () => {
      if (timer) clearTimeout(timer);
      await doFetch();
      schedule();
    };

    const onVisibility = () => {
      if (cancelled || paused) return;
      if (typeof document === "undefined" || document.hidden) return;
      if (timer) clearTimeout(timer);
      (async () => {
        await doFetch();
        schedule();
      })();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);

    (async () => {
      if (!paused) await doFetch();
      schedule();
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (controller) controller.abort();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
      refetchRef.current = null;
    };
  }, [minutes, connectionId, paused]);

  useEffect(() => {
    let cancelled = false;
    let timer = null;
    let controller = null;

    const doLimits = async () => {
      if (controller) controller.abort();
      controller = new AbortController();
      try {
        const res = await fetch("/api/insights/limits?codex=1", {
          signal: signalWithTimeout(controller, 15000),
          headers: { Accept: "application/json" },
        });
        if (!res.ok) throw new Error(`HTTP_${res.status}`);
        const body = await res.json();
        const accounts = (body && body.data && Array.isArray(body.data.accounts) && body.data.accounts) || (body && Array.isArray(body.accounts) && body.accounts) || [];
        const map = {};
        for (const account of [...accounts, ...(body?.data?.codexAccounts || [])]) {
          if (account && account.id) map[account.id] = account;
        }
        if (cancelled || !mountedRef.current) return;
        setLimitsById(map);
        setLimitsLoading(false);
      } catch (err) {
        if (err && err.name === "AbortError") return;
        if (cancelled || !mountedRef.current) return;
        setLimitsById({});
        setLimitsLoading(false);
      }
    };

    const schedule = () => {
      if (cancelled || paused) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        if (cancelled) return;
        if (typeof document !== "undefined" && document.hidden) {
          schedule();
          return;
        }
        await doLimits();
        schedule();
      }, 60000);
    };

    (async () => {
      if (!paused) await doLimits();
      schedule();
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (controller) controller.abort();
    };
  }, [paused]);

  const refetch = useCallback(() => {
    if (!refetchRef.current) return Promise.resolve();
    return refetchRef.current();
  }, []);

  const stale = lastSuccessAt ? now - lastSuccessAt > 10000 : false;

  return { data, loading, error, stale, lastSuccessAt, now, refetch, limitsById, limitsLoading };
}

function mapSessionToRecent(session) {
  const last = session?.lastTiming;
  if (!last || !session) return null;
  return {
    timestamp: last.at ?? session.lastSeenAt ?? null,
    model: session.model ?? "unknown",
    requestedModel: session.model ?? null,
    provider: session.provider ?? "",
    clientTool: session.clientTool ?? null,
    status: last.ok === false ? "error" : "ok",
    promptTokens: last.contextTokens || 0,
    completionTokens: last.outTokens || 0,
    cachedTokens: 0,
  };
}

export function useLiveFeed({ paused, data } = {}) {
  const [recentRequests, setRecentRequests] = useState([]);
  const [errorProvider, setErrorProvider] = useState(null);
  const [pending, setPending] = useState(null);
  const [connected, setConnected] = useState(false);
  const pollDataRef = useRef(null);
  pollDataRef.current = data || null;

  useEffect(() => {
    if (paused) {
      setConnected(false);
      return undefined;
    }
    if (typeof window === "undefined" || typeof EventSource === "undefined") return undefined;
    let source = null;
    let timer = null;
    let attempts = 0;
    let closed = false;

    const isHidden = () => typeof document !== "undefined" && document.hidden;

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const closeSource = () => {
      if (source) source.close();
      source = null;
    };

    const applyPollFallback = () => {
      const payload = pollDataRef.current;
      if (!payload || !Array.isArray(payload.sessions)) return false;
      const mapped = payload.sessions.map(mapSessionToRecent).filter(Boolean);
      if (mapped.length) setRecentRequests(mapped);
      if (Array.isArray(payload.errorsByProvider) && payload.errorsByProvider.length) {
        setErrorProvider(payload.errorsByProvider[0].provider || null);
      } else {
        setErrorProvider(null);
      }
      const inFlight = Number.isFinite(payload.summary?.inFlight) ? payload.summary.inFlight : 0;
      setPending(inFlight > 0 ? { byModel: { __live__: inFlight } } : null);
      return mapped.length > 0;
    };

    const schedule = () => {
      if (closed || paused || isHidden()) return;
      clearTimer();
      const delay = Math.min(30000, 1000 * 2 ** attempts);
      attempts += 1;
      timer = setTimeout(connect, delay);
    };

    const connect = () => {
      if (closed || paused || isHidden()) return;
      closeSource();
      source = new EventSource("/api/usage/stream");
      source.onmessage = (ev) => {
        let parsed = null;
        try {
          parsed = JSON.parse(ev.data);
        } catch {
          parsed = null;
        }
        if (!parsed || typeof parsed !== "object") return;
        attempts = 0;
        setConnected(true);
        if (Array.isArray(parsed.recentRequests)) setRecentRequests(parsed.recentRequests.slice(0, 50));
        if ("errorProvider" in parsed) setErrorProvider(parsed.errorProvider ?? null);
        if ("pending" in parsed) setPending(parsed.pending ?? null);
      };
      source.onerror = () => {
        setConnected(false);
        closeSource();
        applyPollFallback();
        schedule();
      };
    };

    const onVisibility = () => {
      if (closed || paused) return;
      if (isHidden()) {
        clearTimer();
        closeSource();
        setConnected(false);
        return;
      }
      attempts = 0;
      connect();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);

    if (!applyPollFallback()) setConnected(false);
    connect();

    return () => {
      closed = true;
      clearTimer();
      closeSource();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [paused]);

  useEffect(() => {
    if (paused || connected) return;
    if (!data) return;
    const mapped = (Array.isArray(data.sessions) ? data.sessions : []).map(mapSessionToRecent).filter(Boolean);
    if (mapped.length) setRecentRequests(mapped);
    if (Array.isArray(data.errorsByProvider) && data.errorsByProvider.length) {
      setErrorProvider(data.errorsByProvider[0].provider || null);
    } else {
      setErrorProvider(null);
    }
    const inFlight = Number.isFinite(data.summary?.inFlight) ? data.summary.inFlight : 0;
    setPending(inFlight > 0 ? { byModel: { __live__: inFlight } } : null);
  }, [data, paused, connected]);

  return { recentRequests, errorProvider, pending, connected };
}

export function DeltaBadge({ deltaPct, invert = false }) {
  if (!isFiniteNumber(deltaPct)) {
    return <span className="inline-flex items-center gap-0.5 text-[11px] font-medium tabular-nums text-faint">-</span>;
  }
  const positive = deltaPct > 0.05;
  const negative = deltaPct < -0.05;
  const good = positive ? !invert : negative ? invert : null;
  const colorClass = good === null ? "text-muted" : good ? "text-highlight" : "text-danger";
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-medium tabular-nums ${colorClass}`}>
      {positive ? (
        <span className="material-symbols-outlined" style={{ fontSize: 12 }} aria-hidden="true">
          arrow_upward
        </span>
      ) : negative ? (
        <span className="material-symbols-outlined" style={{ fontSize: 12 }} aria-hidden="true">
          arrow_downward
        </span>
      ) : null}
      {fmtDeltaPct(deltaPct)}
    </span>
  );
}

export function Sparkline({ values, color, width = 72, height = 20, strokeWidth = 1.5 }) {
  const points = useMemo(() => {
    const arr = (Array.isArray(values) ? values : []).map((v) => (isFiniteNumber(v) ? v : 0));
    if (arr.length === 0) return "";
    const min = Math.min(...arr);
    const max = Math.max(...arr);
    const range = max - min;
    const pad = height * 0.15;
    const innerHeight = height - pad * 2;
    return arr
      .map((v, i) => {
        const x = arr.length === 1 ? width / 2 : (i / (arr.length - 1)) * width;
        const y = range === 0 ? height / 2 : pad + innerHeight - ((v - min) / range) * innerHeight;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [values, width, height]);

  if (!points) return <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" className="shrink-0" />;

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true" className="shrink-0">
      <polyline points={points} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
