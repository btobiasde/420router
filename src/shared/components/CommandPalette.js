"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { useTheme } from "@/shared/hooks/useTheme";
import { useNotificationStore } from "@/store/notificationStore";
import { Spinner } from "@/shared/components/Loading";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { APP_CONFIG, GITHUB_CONFIG } from "@/shared/constants/config";
import { fetchJson, invalidateClientFetch, peekJson } from "@/shared/services/clientFetchCache";
import { bugReportUrl } from "@/shared/utils/bugReport";
import {
  MAX_RESULTS,
  buildActions,
  buildCliToolEntries,
  buildDynamicEntries,
  buildNavPageEntries,
  buildPageEntries,
  buildSettingsEntries,
  buildTabEntries,
  dedupeEntries,
  normalizeText,
  searchEntries,
} from "@/shared/utils/paletteSearch";
import { cn } from "@/shared/utils/cn";

const EMPTY = [];
const RECENT_KEY = "commandPalette.recent.v1";
const RECENT_LIMIT = 5;
const HASH_WAIT_MS = 4000;
const HASH_POLL_MS = 40;
const GROUP_ORDER = ["Recent", "Actions", "Pages", "Settings", "Providers", "Combos", "API keys"];
const NETWORK_URLS = {
  admin: ["/api/settings", "/api/providers", "/api/combos", "/api/provider-nodes", "/api/keys"],
  operator: ["/api/providers", "/api/combos", "/api/provider-nodes"],
  user: ["/api/keys"],
};

function recentKeyOf(entry) {
  return entry.key || entry.id;
}

function readRecent() {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string").slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

function writeRecent(ids) {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(ids.slice(0, RECENT_LIMIT)));
  } catch {
    return;
  }
}

function announceHash(href) {
  const target = new URL(href, window.location.origin);
  const started = Date.now();
  const check = () => {
    const { pathname, search, hash } = window.location;
    if (pathname === target.pathname && search === target.search && hash === target.hash) {
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      return;
    }
    if (Date.now() - started < HASH_WAIT_MS) window.setTimeout(check, HASH_POLL_MS);
  };
  window.setTimeout(check, HASH_POLL_MS);
}

function optionIdOf(entry) {
  return `command-palette-option-${String(entry.id).replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

function staticEntriesFor(role, features) {
  const page = typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "";
  let bugUrl = "";
  try {
    bugUrl = bugReportUrl({ version: APP_CONFIG.version, page, userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "" }) || "";
  } catch {
    bugUrl = "";
  }
  return dedupeEntries([
    ...buildActions({ role, bugUrl, repoUrl: GITHUB_CONFIG.repoUrl }),
    ...buildPageEntries(role, features),
    ...buildNavPageEntries(role, features),
    ...buildTabEntries(role),
    ...buildSettingsEntries(role),
    ...buildCliToolEntries(role),
  ]);
}

function dynamicEntriesFor(role, cache) {
  const sources = NETWORK_URLS[role] || [];
  if (!sources.length) return EMPTY;
  return buildDynamicEntries({
    role,
    providersData: cache["/api/providers"],
    combosData: cache["/api/combos"],
    nodesData: cache["/api/provider-nodes"],
    keysData: cache["/api/keys"],
  });
}

function dynamicCached(role) {
  const out = {};
  let ready = true;
  for (const url of NETWORK_URLS[role] || []) {
    const value = peekJson(url);
    if (value === undefined) ready = false;
    else out[url] = value;
  }
  return { cache: out, ready };
}

function Highlight({ text, query }) {
  const tokens = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  const value = String(text || "");
  if (!tokens.length) return value;
  const lower = normalizeText(value);
  if (lower.length !== value.length) return value;
  const marks = new Array(value.length).fill(false);
  for (const token of tokens) {
    const needle = normalizeText(token);
    if (!needle || needle.length !== token.length) continue;
    let from = 0;
    while (from <= lower.length - needle.length) {
      const at = lower.indexOf(needle, from);
      if (at === -1) break;
      for (let i = at; i < at + needle.length; i++) marks[i] = true;
      from = at + needle.length;
    }
  }
  if (!marks.some(Boolean)) return value;
  const parts = [];
  let start = 0;
  for (let i = 1; i <= value.length; i++) {
    if (i === value.length || marks[i] !== marks[start]) {
      const chunk = value.slice(start, i);
      parts.push(marks[start] ? <mark key={start} className="bg-w-16 text-foreground">{chunk}</mark> : chunk);
      start = i;
    }
  }
  return parts;
}

Highlight.propTypes = { text: PropTypes.string, query: PropTypes.string };

function EntryIcon({ entry, active }) {
  if (entry.providerId) {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center">
        <ProviderIcon providerId={entry.providerId} alt="" size={16} className="shrink-0" fallbackText={String(entry.title || "?").slice(0, 1).toUpperCase()} />
      </span>
    );
  }
  return (
    <span className={cn("material-symbols-outlined shrink-0 text-[16px]", active ? "text-foreground" : "text-icon")} aria-hidden="true">{entry.icon || "search"}</span>
  );
}

EntryIcon.propTypes = { entry: PropTypes.object.isRequired, active: PropTypes.bool };

export default function CommandPalette({ role = "user", open: controlledOpen, onOpenChange }) {
  const router = useRouter();
  const { toggleTheme } = useTheme();
  const [internalOpen, setInternalOpen] = useState(false);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [activeId, setActiveId] = useState("");
  const [features, setFeatures] = useState({});
  const [dynamic, setDynamic] = useState(EMPTY);
  const [loading, setLoading] = useState(false);
  const [recentIds, setRecentIds] = useState(EMPTY);
  const [mounted, setMounted] = useState(false);
  const [restoreTick, setRestoreTick] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const requestRef = useRef(0);
  const triggerRef = useRef(null);

  const open = controlledOpen === undefined ? internalOpen : controlledOpen;
  const setOpen = useCallback((next) => {
    if (onOpenChange) onOpenChange(next);
    if (controlledOpen === undefined) setInternalOpen(next);
  }, [controlledOpen, onOpenChange]);

  useEffect(() => {
    const timer = window.setTimeout(() => setMounted(true), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const requestId = ++requestRef.current;
    let cancelled = false;
    setRecentIds(readRecent());
    const cached = dynamicCached(role);
    if (cached.ready) {
      setDynamic(dynamicEntriesFor(role, cached.cache));
      if (cached.cache["/api/settings"]?.enableTranslator) setFeatures((prev) => (prev.translator ? prev : { ...prev, translator: true }));
    }
    const urls = NETWORK_URLS[role] || [];
    if (!urls.length) {
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    (async () => {
      const results = await Promise.all(urls.map((url) => fetchJson(url).catch(() => null)));
      if (cancelled || requestRef.current !== requestId) return;
      const cache = {};
      urls.forEach((url, index) => {
        if (results[index] !== null && results[index] !== undefined) cache[url] = results[index];
        else if (peekJson(url) !== undefined) cache[url] = peekJson(url);
      });
      const settings = cache["/api/settings"];
      if (role === "admin" && settings?.enableTranslator) setFeatures((prev) => (prev.translator ? prev : { ...prev, translator: true }));
      setDynamic(dynamicEntriesFor(role, cache));
      setLoading(false);
    })();
    return () => {
      cancelled = true;
      requestRef.current += 1;
    };
  }, [open, role]);

  useEffect(() => {
    if (!open) return undefined;
    if (document.activeElement !== inputRef.current) triggerRef.current = document.activeElement;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  const staticEntries = useMemo(() => (open ? staticEntriesFor(role, features) : EMPTY), [open, role, features]);

  const allEntries = useMemo(() => dedupeEntries([...staticEntries, ...dynamic]), [staticEntries, dynamic]);

  const recentEntries = useMemo(() => {
    if (!recentIds.length || !open) return EMPTY;
    const byKey = new Map(allEntries.map((entry) => [recentKeyOf(entry), entry]));
    const out = [];
    for (const id of recentIds) {
      const entry = byKey.get(id);
      if (entry) out.push(entry);
    }
    return out.slice(0, RECENT_LIMIT).map((entry) => ({ ...entry, group: "Recent" }));
  }, [recentIds, allEntries, open]);

  const results = useMemo(() => {
    const trimmed = deferredQuery.trim();
    if (!trimmed) {
      const picked = [];
      const seen = new Set();
      for (const entry of [...recentEntries, ...searchEntries(allEntries, "", { limit: MAX_RESULTS })]) {
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        picked.push(entry);
        if (picked.length >= MAX_RESULTS) break;
      }
      return picked;
    }
    return searchEntries(allEntries, trimmed, { limit: MAX_RESULTS });
  }, [recentEntries, allEntries, deferredQuery]);

  const activeIndex = useMemo(() => {
    if (!results.length) return -1;
    const found = results.findIndex((entry) => recentKeyOf(entry) === activeId);
    return found === -1 ? 0 : found;
  }, [results, activeId]);

  const activeEntry = activeIndex >= 0 ? results[activeIndex] : null;

  const grouped = useMemo(() => {
    const map = new Map();
    results.forEach((entry, index) => {
      if (!map.has(entry.group)) map.set(entry.group, []);
      map.get(entry.group).push({ ...entry, index });
    });
    return GROUP_ORDER.filter((group) => map.has(group)).map((group) => ({ group, items: map.get(group) }));
  }, [results]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setActiveId("");
    setRestoreTick((n) => n + 1);
  }, [setOpen]);

  useEffect(() => {
    if (open || restoreTick === 0) return undefined;
    const trigger = triggerRef.current;
    if (!trigger || typeof trigger.focus !== "function" || !document.contains(trigger)) return undefined;
    const timer = window.setTimeout(() => trigger.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open, restoreTick]);

  const remember = useCallback((entry) => {
    const id = recentKeyOf(entry);
    if (!id) return;
    const next = [id, ...readRecent().filter((item) => item !== id)].slice(0, RECENT_LIMIT);
    writeRecent(next);
    setRecentIds(next);
  }, []);

  const runEntry = useCallback(async (entry) => {
    if (!entry) return;
    const run = entry.run || {};
    remember(entry);
    close();
    if (run.type === "href") {
      router.push(run.href);
      if (run.href.includes("#")) announceHash(run.href);
      return;
    }
    if (run.type === "external") {
      window.open(run.url, "_blank", "noopener,noreferrer");
      return;
    }
    if (run.type === "theme") {
      toggleTheme();
      return;
    }
    if (run.type === "logout") {
      let ok = false;
      try {
        const res = await fetch("/api/auth/logout", { method: "POST" });
        ok = res.ok;
      } catch {
        ok = false;
      }
      if (ok) {
        invalidateClientFetch();
        router.replace("/login");
        return;
      }
      useNotificationStore.getState().addNotification?.({ type: "error", message: "Could not log out" });
    }
  }, [close, remember, router, toggleTheme]);

  const moveActive = (delta) => {
    if (!results.length) return;
    const next = ((activeIndex + delta) % results.length + results.length) % results.length;
    setActiveId(recentKeyOf(results[next]));
  };

  const jumpActive = (edge) => {
    if (!results.length) return;
    const next = edge === "end" ? results.length - 1 : 0;
    setActiveId(recentKeyOf(results[next]));
  };

  const handleKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActive(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(-1);
      return;
    }
    if (event.key === "Home" && event.ctrlKey === false && event.metaKey === false) {
      event.preventDefault();
      jumpActive("start");
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      jumpActive("end");
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      runEntry(results[activeIndex]);
      return;
    }
    if (event.key === "Tab") {
      const panel = listRef.current?.closest('[role="dialog"]');
      if (!panel) return;
      const focusable = Array.from(panel.querySelectorAll('input, button:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter((el) => el.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  useEffect(() => {
    if (!open || !activeEntry) return;
    const key = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(recentKeyOf(activeEntry)) : recentKeyOf(activeEntry).replace(/["\\]/g, "\\$&");
    const active = listRef.current?.querySelector(`[data-key="${key}"]`);
    active?.scrollIntoView({ block: "nearest" });
  }, [activeEntry, open]);

  if (!mounted || !open) return null;

  const busy = loading && results.length === 0;
  const trimmedQuery = deferredQuery.trim();

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-start justify-center sm:p-4 sm:pt-[12vh]" role="presentation">
      <div className="absolute inset-0 bg-scrim backdrop-blur-[2px]" onClick={close} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        tabIndex={-1}
        className="popup-enter relative flex max-h-[100dvh] w-full max-w-none flex-col overflow-hidden rounded-none border border-w-10 bg-surface text-text-main shadow-[var(--shadow-popup)] focus:outline-none sm:max-h-[min(640px,76dvh)] sm:max-w-[560px]"
      >
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-w-8 px-3">
          <span className="material-symbols-outlined text-icon text-[16px]" aria-hidden="true">search</span>
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Search pages, settings, providers, combos and actions"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-autocomplete="list"
            aria-activedescendant={activeEntry ? optionIdOf(activeEntry) : undefined}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search pages, settings, providers, combos and actions"
            className="min-w-0 flex-1 bg-transparent text-[16px] text-foreground placeholder:text-faint focus:outline-none sm:text-[13px]"
          />
          {loading ? <Spinner size="xs" className="shrink-0 text-icon" label="Loading results" /> : null}
          <kbd className="hidden shrink-0 border border-w-10 px-1.5 py-0.5 font-mono text-[10px] text-faint sm:inline-block">Esc</kbd>
          <button type="button" onClick={close} aria-label="Close search" className="-mr-1 flex size-8 shrink-0 items-center justify-center text-icon hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70 sm:hidden">
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
          </button>
        </div>

        <div role="listbox" id="command-palette-listbox" aria-label="Results" ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1 custom-scrollbar">
          {busy ? (
            <div className="flex flex-col gap-2 px-3 py-2" role="status" aria-busy="true">
              <span className="sr-only">Loading results</span>
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex h-8 items-center gap-2">
                  <span className="skel size-4 shrink-0" />
                  <span className="skel h-3 w-40" />
                </div>
              ))}
            </div>
          ) : results.length === 0 ? (
            <div className="flex flex-col items-center gap-1 px-6 py-8 text-center">
              <span className="material-symbols-outlined text-[18px] text-foreground" aria-hidden="true">search_off</span>
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">No results</p>
              <p className="text-[13px] text-muted">
                {trimmedQuery
                  ? `Nothing matches "${trimmedQuery}". Try a page name, a setting or a provider.`
                  : "Start typing a page name, a setting or a provider."}
              </p>
            </div>
          ) : (
            grouped.map(({ group, items }) => (
              <div key={group} role="group" aria-label={group} className="flex flex-col">
                <div className="ui-kicker flex h-7 items-center px-3">{group}</div>
                {items.map((entry) => {
                  const active = entry.index === activeIndex;
                  return (
                    <div
                      key={`${group}:${entry.id}`}
                      id={optionIdOf(entry)}
                      role="option"
                      aria-selected={active}
                      data-key={recentKeyOf(entry)}
                      data-index={entry.index}
                      onMouseMove={() => { if (!active) setActiveId(recentKeyOf(entry)); }}
                      onClick={() => runEntry(entry)}
                      className={cn(
                        "flex min-h-8 cursor-pointer items-center gap-2.5 px-3 py-1.5 text-[13px] transition-[background-color,color] duration-150 ease-terminal",
                        active ? "bg-w-10 text-foreground" : "text-w-90"
                      )}
                    >
                      <EntryIcon entry={entry} active={active} />
                      <span className="min-w-0 flex-1 truncate" title={entry.title}><Highlight text={entry.title} query={query} /></span>
                      {entry.subtitle ? <span className="hidden max-w-[45%] shrink-0 truncate font-mono text-[11px] text-muted sm:block" title={entry.subtitle}>{entry.subtitle}</span> : null}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="hidden h-9 shrink-0 items-center justify-between gap-3 border-t sm:flex border-w-8 px-3 font-mono text-[11px] text-faint">
          <span>Settings, pages and providers in one place</span>
          <span className="flex shrink-0 items-center gap-2">
            <span><kbd className="border border-w-10 px-1 text-[10px]">↑↓</kbd> move</span>
            <span><kbd className="border border-w-10 px-1 text-[10px]">↵</kbd> open</span>
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}

CommandPalette.propTypes = {
  role: PropTypes.oneOf(["admin", "operator", "user"]),
  open: PropTypes.bool,
  onOpenChange: PropTypes.func,
};
