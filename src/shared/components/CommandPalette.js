"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { useTheme } from "@/shared/hooks/useTheme";
import { useNotificationStore } from "@/store/notificationStore";
import { getNavItems, matchNavSearch } from "@/shared/constants/navigation";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import { fetchJson, invalidateClientFetch } from "@/shared/services/clientFetchCache";
import { cn } from "@/shared/utils/cn";

const EMPTY = [];

function normalize(value) {
  return String(value || "").toLowerCase();
}

function tokenScore(text, tokens) {
  const hay = normalize(text);
  if (!hay) return -1;
  let score = 0;
  for (const token of tokens) {
    const at = hay.indexOf(token);
    if (at === -1) return -1;
    score += at === 0 ? 3 : 1;
    if (hay === token) score += 2;
  }
  return score;
}

function entryScore(entry, tokens) {
  if (tokens.length === 0) return Math.max(0, entry.priority || 0) + (entry.group === "Pages" ? 10 : 0);
  const titleScore = tokenScore(entry.title, tokens);
  const subScore = tokenScore(entry.subtitle, tokens);
  const keyScore = tokenScore(entry.keywords, tokens);
  const best = Math.max(titleScore >= 0 ? titleScore + 4 : -1, subScore, keyScore);
  return best;
}

async function loadResults(role) {
  const admin = role === "admin";
  const canBrowse = admin || role === "operator";
  const features = {};
  if (admin) {
    try {
      const settings = await fetchJson("/api/settings");
      if (settings?.enableTranslator) features.translator = true;
    } catch {
      // translator stays hidden when settings cannot be read
    }
  }
  const results = getNavItems(role, features).map((item) => ({
    id: `nav:${item.href}`,
    group: "Pages",
    title: item.label,
    subtitle: item.groupLabel || "Page",
    icon: item.icon,
    keywords: [item.href, ...(item.keywords || [])].join(" "),
    priority: 5,
    run: { type: "href", href: item.href },
  }));

  if (canBrowse) {
    const [providersRes, combosRes, nodesRes] = await Promise.all([
      fetchJson("/api/providers"),
      fetchJson("/api/combos"),
      fetchJson("/api/provider-nodes"),
    ]);
    const nodeNames = new Map((nodesRes?.nodes || []).map((node) => [node.id, node.name]));
    for (const connection of providersRes?.connections || []) {
      const provider = connection?.provider;
      if (!provider) continue;
      const name = connection?.name || provider;
      const providerName = nodeNames.get(provider) || AI_PROVIDERS[provider]?.name || provider;
      results.push({
        id: `provider:${connection.id || `${provider}-${name}`}`,
        group: "Providers",
        title: name,
        subtitle: providerName,
        icon: "dns",
        keywords: [provider, providerName, "provider", "connection", "account"].join(" "),
        priority: 2,
        run: { type: "href", href: `/dashboard/providers/${encodeURIComponent(provider)}` },
      });
    }
    for (const combo of combosRes?.combos || []) {
      if (!combo?.name) continue;
      results.push({
        id: `combo:${combo.id || combo.name}`,
        group: "Combos",
        title: combo.name,
        subtitle: (combo.models || []).length === 1 ? "1 model" : `${(combo.models || []).length} models`,
        icon: "layers",
        keywords: [combo.name, "combo", "fallback"].join(" "),
        priority: 2,
        run: { type: "href", href: "/dashboard/combos" },
      });
    }
  }

  return results;
}

function Highlight({ text, query }) {
  const tokens = normalize(query).split(/\s+/).filter(Boolean);
  const value = String(text || "");
  if (!tokens.length) return value;
  const lower = value.toLowerCase();
  const marks = new Array(value.length).fill(false);
  for (const token of tokens) {
    let from = 0;
    while (from <= lower.length - token.length) {
      const at = lower.indexOf(token, from);
      if (at === -1) break;
      for (let i = at; i < at + token.length; i++) marks[i] = true;
      from = at + token.length;
    }
  }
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

export default function CommandPalette({ role = "user", open: controlledOpen, onOpenChange }) {
  const router = useRouter();
  const { toggleTheme } = useTheme();
  const [internalOpen, setInternalOpen] = useState(false);
  const [session, setSession] = useState({ id: 0, query: "", activeIndex: 0, entries: EMPTY, loading: false });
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
    const handleKeyDown = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      if (normalize(event.key) !== "k") return;
      const active = document.activeElement;
      if (active && (active.closest?.(".monaco-editor") || active.closest?.("[data-monaco-editor]") || active.classList?.contains("inputarea"))) return;
      event.preventDefault();
      triggerRef.current = active;
      setOpen(!open);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, setOpen]);

  useEffect(() => {
    if (!open) return undefined;
    const requestId = ++requestRef.current;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSession((prev) => ({ ...prev, loading: true, activeIndex: 0 }));
      loadResults(role).then((result) => {
        if (cancelled || requestRef.current !== requestId) return;
        setSession((prev) => ({ ...prev, entries: result, loading: false }));
      });
    }, 0);
    return () => {
      cancelled = true;
      requestRef.current += 1;
      window.clearTimeout(timer);
    };
  }, [open, role]);

  useEffect(() => {
    if (!open) return undefined;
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

  const query = session.query;
  const activeIndex = session.activeIndex;
  const entries = session.entries;
  const loading = session.loading;

  const actions = useMemo(() => {
    const items = [];
    if (role === "admin") {
      items.push({
        id: "action:create-key",
        group: "Actions",
        title: "Create API key",
        subtitle: "Open the Endpoint page",
        icon: "key",
        keywords: "create key api endpoint new key",
        priority: 1,
        run: { type: "href", href: "/dashboard/endpoint" },
      });
    }
    items.push({
      id: "action:theme",
      group: "Actions",
      title: "Toggle theme",
      subtitle: "Switch between dark and light",
      icon: "contrast",
      keywords: "theme dark light mode appearance",
      priority: 1,
      run: { type: "theme" },
    });
    items.push({
      id: "action:logout",
      group: "Actions",
      title: "Log out",
      subtitle: "Sign out of the dashboard",
      icon: "logout",
      keywords: "logout sign out log out exit",
      priority: 1,
      run: { type: "logout" },
    });
    return items;
  }, [role]);

  const allEntries = useMemo(() => [...entries, ...actions], [entries, actions]);

  const results = useMemo(() => {
    const tokens = normalize(query).trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
      const ordered = allEntries.filter((entry) => entry.group === "Actions" || entry.priority >= 5 || entry.group === "Providers" || entry.group === "Combos");
      const capped = [];
      const perGroup = {};
      for (const entry of ordered) {
        perGroup[entry.group] = (perGroup[entry.group] || 0) + 1;
        if (perGroup[entry.group] > 12) continue;
        capped.push({ ...entry, score: entryScore(entry, tokens) });
      }
      return capped.sort((a, b) => b.score - a.score);
    }
    return allEntries
      .map((entry) => ({ ...entry, score: entryScore(entry, tokens) }))
      .filter((entry) => entry.score >= 0 && (entry.score > 0 || matchNavSearch({ label: entry.title, keywords: [entry.subtitle, entry.keywords] }, query)))
      .sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title)))
      .slice(0, 40);
  }, [allEntries, query]);

  const grouped = useMemo(() => {
    const order = ["Actions", "Pages", "Providers", "Combos"];
    const map = new Map();
    results.forEach((entry, index) => {
      if (!map.has(entry.group)) map.set(entry.group, []);
      map.get(entry.group).push({ ...entry, index });
    });
    return order.filter((group) => map.has(group)).map((group) => ({ group, items: map.get(group) }));
  }, [results]);

  const optionId = (index) => `command-palette-option-${index}`;

  const close = useCallback(() => {
    setOpen(false);
    setSession((prev) => ({ ...prev, query: "", activeIndex: 0 }));
    setRestoreTick((n) => n + 1);
  }, [setOpen]);

  useEffect(() => {
    if (open || restoreTick === 0) return undefined;
    const trigger = triggerRef.current;
    if (!trigger || typeof trigger.focus !== "function" || !document.contains(trigger)) return undefined;
    const timer = window.setTimeout(() => trigger.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open, restoreTick]);

  const runEntry = useCallback(async (entry) => {
    if (!entry) return;
    close();
    const run = entry.run || {};
    if (run.type === "href") {
      router.push(run.href);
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
  }, [close, router, toggleTheme]);

  const setQuery = (next) => {
    setSession((prev) => ({ ...prev, query: next, activeIndex: 0 }));
  };

  const moveActive = (delta) => {
    setSession((prev) => {
      const count = results.length;
      const next = count ? ((prev.activeIndex + delta) % count + count) % count : 0;
      return { ...prev, activeIndex: next };
    });
  };

  const focusActive = (index) => {
    setSession((prev) => (prev.activeIndex === index ? prev : { ...prev, activeIndex: index }));
  };

  const pickEntry = (entry) => {
    runEntry(entry);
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
    if (!open) return;
    const active = listRef.current?.querySelector(`[data-index="${activeIndex}"]`);
    active?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  if (!mounted || !open) return null;

  const activeEntry = results[activeIndex] || null;

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-start justify-center p-4 pt-[12vh] sm:pt-[14vh]" role="presentation">
      <div className="absolute inset-0 bg-scrim backdrop-blur-[2px]" onClick={close} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        tabIndex={-1}
        className="popup-enter relative flex max-h-[calc(100dvh-48px)] w-full max-w-[560px] flex-col overflow-hidden rounded-none border border-w-10 bg-surface text-text-main shadow-[var(--shadow-popup)] focus:outline-none"
      >
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-w-8 px-3">
          <span className="material-symbols-outlined text-icon text-[16px]" aria-hidden="true">search</span>
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Search pages, providers, combos and actions"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-autocomplete="list"
            aria-activedescendant={activeEntry ? optionId(activeIndex) : undefined}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search pages, providers, combos and actions"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-faint focus:outline-none"
          />
          <kbd className="shrink-0 border border-w-10 px-1.5 py-0.5 font-mono text-[10px] text-faint">Esc</kbd>
        </div>

        <div role="listbox" id="command-palette-listbox" aria-label="Results" ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1 custom-scrollbar">
          {loading ? (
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
              <p className="text-[13px] text-muted">Try another name, provider or action.</p>
            </div>
          ) : (
            grouped.map(({ group, items }) => (
              <div key={group} role="group" aria-label={group} className="flex flex-col">
                <div className="ui-kicker flex h-7 items-center px-3">{group}</div>
                {items.map((entry) => {
                  const active = entry.index === activeIndex;
                  return (
                    <div
                      key={entry.id}
                      id={optionId(entry.index)}
                      role="option"
                      aria-selected={active}
                      data-index={entry.index}
                      onMouseMove={() => focusActive(entry.index)}
                      onClick={() => pickEntry(entry)}
                      className={cn(
                        "flex min-h-8 cursor-pointer items-center gap-2.5 px-3 py-1.5 text-[13px] transition-[background-color,color] duration-150 ease-terminal",
                        active ? "bg-w-10 text-foreground" : "text-w-90"
                      )}
                    >
                      <span className={cn("material-symbols-outlined shrink-0 text-[16px]", active ? "text-foreground" : "text-icon")} aria-hidden="true">{entry.icon}</span>
                      <span className="min-w-0 flex-1 truncate"><Highlight text={entry.title} query={query} /></span>
                      {entry.subtitle ? <span className="hidden max-w-[45%] shrink-0 truncate font-mono text-[11px] text-muted sm:block">{entry.subtitle}</span> : null}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex h-9 shrink-0 items-center justify-between gap-3 border-t border-w-8 px-3 font-mono text-[11px] text-faint">
          <span />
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
