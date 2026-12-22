"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, ConfirmModal, Input, PageHeader, Select } from "@/shared/components/ui";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { CONSOLE_LOG_CONFIG } from "@/shared/constants/config";
import {
  FOLLOW_THRESHOLD_PX,
  LOG_LEVELS,
  SOURCE_ALL,
  backoffDelay,
  countByLevel,
  downloadFileName,
  extractSources,
  filterEntries,
  formatCount,
  isJsonLike,
  isNearBottom,
  mergeLogLines,
  parseLogLines,
  prettyJson,
  splitHighlight,
  toDownloadText,
} from "@/lib/consoleLogView";

const CLIENT_LOG_LIMIT = CONSOLE_LOG_CONFIG.clientMaxLines;
const MAX_PENDING_LINES = 5000;
const ROW_HEIGHT = 22;
const VIRTUAL_OVERSCAN = 12;
const MIN_RENDERED_ROWS = 40;
const PAUSE_RELEASE_POLL_MS = 500;
const CONNECTION_ATTEMPT_RESET_MS = 10000;
const DRIFT_TOLERANCE_PX = 1;

const LEVEL_OPTIONS = LOG_LEVELS.map((level) => ({ value: level, label: level[0].toUpperCase() + level.slice(1) }));

const LEVEL_BADGE_VARIANT = {
  error: "danger",
  warn: "warning",
  info: "highlight",
  debug: "neutral",
};

const LEVEL_ROW_TONE = {
  error: "text-danger",
  warn: "text-warning",
  info: "",
  debug: "text-muted",
};

const CONNECTION_STATE = {
  live: { label: "Live", dot: "bg-highlight" },
  connecting: { label: "Connecting", dot: "bg-muted animate-pulse" },
  reconnecting: { label: "Reconnecting", dot: "bg-warning animate-pulse" },
  disconnected: { label: "Disconnected", dot: "bg-danger" },
};

function hasActiveSelection(container) {
  if (!container || typeof window === "undefined") return false;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  for (let index = 0; index < selection.rangeCount; index += 1) {
    const range = selection.getRangeAt(index);
    if (container.contains(range.commonAncestorContainer)) return true;
    if (container.contains(range.startContainer) || container.contains(range.endContainer)) return true;
  }
  return false;
}

function HighlightedText({ text, query }) {
  const parts = useMemo(() => splitHighlight(text, query), [text, query]);
  if (parts.length === 1 && !parts[0].match) return parts[0].text;
  return parts.map((part, index) =>
    part.match ? (
      <mark key={index} className="bg-warning-soft text-warning">
        {part.text}
      </mark>
    ) : (
      <span key={index}>{part.text}</span>
    )
  );
}

function LogRowContent({ entry, showTimestamp, wrap, query, onCopy, copied }) {
  const [expanded, setExpanded] = useState(false);
  const json = isJsonLike(entry.message);
  const variant = LEVEL_BADGE_VARIANT[entry.level] || "neutral";

  return (
    <>
      {showTimestamp ? (
        <span className="truncate text-faint tabular-nums">{entry.timestamp || ""}</span>
      ) : (
        <span aria-hidden="true" />
      )}
      <Badge variant={variant} size="sm">
        {entry.level}
      </Badge>
      {entry.source ? (
        <span className="border border-w-10 bg-w-5 px-1 text-[10px] uppercase tracking-[0.02em] text-label">
          {entry.source}
        </span>
      ) : (
        <span aria-hidden="true" />
      )}
      <span className={`min-w-0 ${LEVEL_ROW_TONE[entry.level] || ""} ${wrap ? "break-all" : "truncate"}`}>
        <HighlightedText text={entry.message} query={query} />
        {json ? (
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-label={expanded ? "Collapse JSON message" : "Expand JSON message"}
            aria-expanded={expanded}
            className="ml-1.5 inline-flex align-[-3px] text-faint hover:text-foreground"
          >
            <span className="material-symbols-outlined text-[14px]">
              {expanded ? "expand_less" : "expand_more"}
            </span>
          </button>
        ) : null}
        {expanded && json ? (
          <pre className="mt-1 mb-1 whitespace-pre-wrap break-all border-l border-w-10 pl-2 text-muted">
            {prettyJson(entry.message)}
          </pre>
        ) : null}
      </span>
      <button
        type="button"
        onClick={() => onCopy(entry)}
        aria-label={`Copy line ${entry.id + 1}`}
        className="p-0.5 text-faint opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/log:opacity-100"
      >
        <span className="material-symbols-outlined text-[14px]">
          {copied ? "check" : "content_copy"}
        </span>
      </button>
    </>
  );
}

function VirtualLogRow({ entry, top, rowHeight, showTimestamp, wrap, query, onCopy, copied }) {
  return (
    <div
      className={`group/log absolute inset-x-0 grid grid-cols-[auto_auto_auto_1fr_auto] items-start gap-2 overflow-hidden border-b border-w-5 px-3 font-mono text-[11.5px] leading-[21px] hover:bg-w-2 ${
        wrap ? "" : "whitespace-pre"
      }`}
      style={{ top, height: rowHeight }}
      data-log-row
    >
      <LogRowContent
        entry={entry}
        showTimestamp={showTimestamp}
        wrap={wrap}
        query={query}
        onCopy={onCopy}
        copied={copied}
      />
    </div>
  );
}

export default function ConsoleLogClient() {
  const [lines, setLines] = useState([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [connection, setConnection] = useState("connecting");
  const [paused, setPaused] = useState(false);
  const [follow, setFollow] = useState(true);
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("all");
  const [source, setSource] = useState(SOURCE_ALL);
  const [wrap, setWrap] = useState(false);
  const [showTimestamps, setShowTimestamps] = useState(true);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [viewport, setViewport] = useState({ scrollTop: 0, height: 0 });
  const [streamError, setStreamError] = useState(null);

  const { copied, copy } = useCopyToClipboard(1500);

  const scrollRef = useRef(null);
  const searchRef = useRef(null);
  const followRef = useRef(true);
  const pausedRef = useRef(false);
  const pendingRef = useRef([]);
  const anchorRef = useRef(null);
  const selectionHoldRef = useRef(false);
  const selectionTimerRef = useRef(null);
  const copiedIdRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const attemptRef = useRef(0);
  const lastOpenRef = useRef(0);

  copiedIdRef.current = copied;

  const appendLines = useCallback((incoming) => {
    if (!incoming.length) return;
    setLines((current) => mergeLogLines(current, incoming, CLIENT_LOG_LIMIT));
  }, []);

  const flushPending = useCallback(() => {
    if (!pendingRef.current.length) return;
    const incoming = pendingRef.current;
    pendingRef.current = [];
    setPendingCount(0);
    appendLines(incoming);
  }, [appendLines]);

  const holdForSelection = useCallback(() => {
    if (selectionTimerRef.current) {
      clearTimeout(selectionTimerRef.current);
      selectionTimerRef.current = null;
    }
    if (!hasActiveSelection(scrollRef.current)) {
      selectionHoldRef.current = false;
      flushPending();
      return;
    }
    selectionHoldRef.current = true;
    selectionTimerRef.current = setTimeout(() => {
      selectionTimerRef.current = null;
      holdForSelection();
    }, PAUSE_RELEASE_POLL_MS);
  }, [flushPending]);

  const receiveLines = useCallback(
    (incoming) => {
      if (!incoming.length) return;
      const selecting = hasActiveSelection(scrollRef.current);
      if (selecting) selectionHoldRef.current = true;
      if (pausedRef.current || selectionHoldRef.current) {
        pendingRef.current = pendingRef.current.concat(incoming).slice(-MAX_PENDING_LINES);
        setPendingCount(pendingRef.current.length);
        if (selectionHoldRef.current && !selectionTimerRef.current) {
          selectionTimerRef.current = setTimeout(holdForSelection, PAUSE_RELEASE_POLL_MS);
        }
        return;
      }
      appendLines(incoming);
    },
    [appendLines, holdForSelection]
  );

  useEffect(() => {
    pausedRef.current = paused;
    if (!paused) flushPending();
  }, [paused, flushPending]);

  useEffect(() => {
    followRef.current = follow;
  }, [follow]);

  useEffect(() => {
    return () => {
      if (selectionTimerRef.current) clearTimeout(selectionTimerRef.current);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    };
  }, []);

  const handleScroll = useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;
    const near = isNearBottom(container, FOLLOW_THRESHOLD_PX);
    setViewport({ scrollTop: container.scrollTop, height: container.clientHeight });
    if (!near) anchorRef.current = null;
    setFollow(near);
    followRef.current = near;
    if (near) flushPending();
  }, [flushPending]);

  const scrollToLatest = useCallback(() => {
    const container = scrollRef.current;
    if (container) container.scrollTop = container.scrollHeight;
    anchorRef.current = null;
    setFollow(true);
    followRef.current = true;
    flushPending();
  }, [flushPending]);

  const entries = useMemo(() => parseLogLines(lines), [lines]);
  const sources = useMemo(() => extractSources(entries), [entries]);
  const levelCounts = useMemo(() => countByLevel(entries), [entries]);
  const filtered = useMemo(() => filterEntries(entries, { query, level, source }), [entries, query, level, source]);
  const isFiltering = Boolean(query.trim()) || level !== "all" || source !== SOURCE_ALL;

  const rowHeight = ROW_HEIGHT;
  const viewportHeight = viewport.height;
  const virtual = !wrap;
  const totalRows = filtered.length;

  let startIndex = 0;
  let endIndex = totalRows;
  if (virtual && viewportHeight > 0) {
    const firstVisible = Math.floor(viewport.scrollTop / rowHeight);
    const lastVisible = Math.ceil((viewport.scrollTop + viewportHeight) / rowHeight);
    startIndex = Math.max(0, firstVisible - VIRTUAL_OVERSCAN);
    endIndex = Math.min(
      totalRows,
      lastVisible + VIRTUAL_OVERSCAN,
      startIndex + Math.max(MIN_RENDERED_ROWS, lastVisible - firstVisible + 2 * VIRTUAL_OVERSCAN)
    );
  }
  const visible = filtered.slice(startIndex, endIndex);
  const totalHeight = virtual ? totalRows * rowHeight : undefined;

  const hasEntries = entries.length > 0;

  useEffect(() => {
    const container = scrollRef.current;

    const measure = () => {
      const node = scrollRef.current;
      if (!node) return;
      setViewport((current) =>
        current.height === node.clientHeight && current.scrollTop === node.scrollTop
          ? current
          : { scrollTop: node.scrollTop, height: node.clientHeight }
      );
    };

    measure();
    if (!container) return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [hasEntries, virtual]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    if (!virtual) {
      container.scrollTop = container.scrollHeight;
      setViewport((current) => ({ ...current, scrollTop: container.scrollTop }));
      return;
    }
    setViewport({ scrollTop: container.scrollTop, height: container.clientHeight });
  }, [wrap, virtual]);

  useEffect(() => {
    if (virtual) return;
    const container = scrollRef.current;
    if (!container) return;
    const bottom = container.scrollHeight - container.clientHeight;

    if (followRef.current && !hasActiveSelection(container)) {
      if (Math.abs(container.scrollTop - bottom) > DRIFT_TOLERANCE_PX) {
        container.scrollTop = bottom;
      }
      return;
    }

    const previous = anchorRef.current;
    if (!previous) {
      const visibleIndex = Math.floor(container.scrollTop / rowHeight);
      const visibleEntry = filtered[visibleIndex];
      anchorRef.current = visibleEntry
        ? { id: visibleEntry.id, offset: container.scrollTop - visibleIndex * rowHeight }
        : null;
      return;
    }

    const newIndex = filtered.findIndex((entry) => entry.id === previous.id);
    if (newIndex === -1) {
      anchorRef.current = null;
      return;
    }

    const target = Math.max(0, newIndex * rowHeight - previous.offset);
    if (Math.abs(container.scrollTop - target) > DRIFT_TOLERANCE_PX) {
      container.scrollTop = target;
    }

    const visibleIndex = Math.floor(container.scrollTop / rowHeight);
    const visibleEntry = filtered[visibleIndex];
    anchorRef.current = visibleEntry
      ? { id: visibleEntry.id, offset: container.scrollTop - visibleIndex * rowHeight }
      : null;
    setViewport((current) =>
      current.scrollTop === container.scrollTop ? current : { ...current, scrollTop: container.scrollTop }
    );
  }, [filtered, rowHeight, virtual]);

  useEffect(() => {
    anchorRef.current = null;
    const container = scrollRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
      setViewport({ scrollTop: container.scrollTop, height: container.clientHeight });
    }
    setFollow(true);
    followRef.current = true;
  }, [query, level, source]);

  useEffect(() => {
    if (source !== SOURCE_ALL && !sources.includes(source)) setSource(SOURCE_ALL);
  }, [sources, source]);

  useEffect(() => {
    let closed = false;
    let source = null;

    const connect = () => {
      source = new EventSource("/api/translator/console-logs/stream");

      source.onopen = () => {
        if (closed) return;
        attemptRef.current = 0;
        lastOpenRef.current = Date.now();
        setConnection("live");
        setStreamError(null);
      };

      source.onmessage = (event) => {
        if (!event.data) return;
        let payload;
        try {
          payload = JSON.parse(event.data);
        } catch {
          setStreamError("Received a malformed stream message");
          return;
        }
        if (payload.type === "init") {
          setLines(payload.logs.slice(-CLIENT_LOG_LIMIT));
        } else if (payload.type === "line") {
          receiveLines([payload.line]);
        } else if (payload.type === "lines") {
          receiveLines(payload.lines);
        } else if (payload.type === "clear") {
          pendingRef.current = [];
          setPendingCount(0);
          setLines([]);
        }
      };

      source.onerror = () => {
        if (closed) return;
        source.close();
        if (Date.now() - lastOpenRef.current > CONNECTION_ATTEMPT_RESET_MS) attemptRef.current = 0;
        const delay = backoffDelay(attemptRef.current);
        attemptRef.current += 1;
        setConnection(attemptRef.current > 2 ? "disconnected" : "reconnecting");
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          if (closed) return;
          setConnection("reconnecting");
          connect();
        }, delay);
      };
    };

    connect();

    return () => {
      closed = true;
      source?.close();
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };
  }, [receiveLines]);

  const handleKeyDown = useCallback((event) => {
    const target = event.target;
    const typing = target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA");

    if (event.key === "/" && !typing) {
      event.preventDefault();
      searchRef.current?.focus();
      return;
    }
    if (event.key === "Escape" && target === searchRef.current) {
      setQuery("");
      return;
    }
    if (event.key === "End" && !typing) {
      event.preventDefault();
      scrollToLatest();
    }
  }, [scrollToLatest]);

  const handleClear = async () => {
    setClearing(true);
    try {
      const response = await fetch("/api/translator/console-logs", { method: "DELETE" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setStreamError(data.error || `Clear failed (${response.status})`);
        return;
      }
      pendingRef.current = [];
      setPendingCount(0);
      setLines([]);
      setConfirmClear(false);
    } catch (error) {
      setStreamError(error.message || "Clear failed");
    } finally {
      setClearing(false);
    }
  };

  const handleCopyLine = useCallback((entry) => copy(entry.raw, entry.id), [copy]);

  const handleCopyVisible = () => {
    copy(toDownloadText(filtered.slice(startIndex, endIndex)), "visible");
  };

  const handleDownload = () => {
    const blob = new Blob([toDownloadText(filtered)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = downloadFileName();
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const connectionState = CONNECTION_STATE[connection] || CONNECTION_STATE.connecting;
  const newLines = pendingCount;
  const visibleCopied = copied === "visible";

  return (
    <div
      className="flex h-[calc(100dvh-88px)] min-w-0 flex-col overflow-hidden outline-none lg:h-[calc(100dvh-152px)]"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
    >
      <PageHeader
        title="Console"
        description="Live server log stream with level and source filters"
        className="min-h-0 flex-1"
        actions={
          <>
            <Button
              size="sm"
              variant={paused ? "secondary" : "ghost"}
              icon={paused ? "play_arrow" : "pause"}
              aria-pressed={paused}
              onClick={() => setPaused((value) => !value)}
            >
              {paused ? "Resume" : "Pause"}
            </Button>
            <Button size="sm" variant="ghost" icon="download" onClick={handleDownload}>
              Download .log
            </Button>
            <Button size="sm" variant="ghost" icon="delete" onClick={() => setConfirmClear(true)}>
              Clear
            </Button>
          </>
        }
      >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-[280px]">
          <Input
            id="console-search"
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search logs  ( / )"
            aria-label="Search logs"
            icon="search"
            inputClassName="pr-8"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center text-faint hover:text-foreground focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
            >
              <span className="material-symbols-outlined text-[14px]">close</span>
            </button>
          ) : null}
        </div>

        <div
          role="group"
          aria-label="Filter by level"
          className="no-scrollbar inline-flex h-8 max-w-full items-stretch divide-x divide-w-10 overflow-x-auto border border-w-10"
        >
          {LEVEL_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={level === option.value}
              onClick={() => setLevel(option.value)}
              className={`shrink-0 px-2.5 font-mono text-[11px] uppercase tracking-[0.02em] transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${
                level === option.value ? "bg-w-10 text-foreground" : "text-w-70 hover:bg-w-5 hover:text-foreground"
              }`}
            >
              {option.label}
              <span className="ml-1.5 text-faint tabular-nums">{levelCounts[option.value] ?? 0}</span>
            </button>
          ))}
        </div>

        <Select
          value={source}
          onChange={(event) => setSource(event.target.value)}
          aria-label="Filter by source"
          options={[
            { value: SOURCE_ALL, label: "All sources" },
            ...sources.map((item) => ({ value: item, label: item })),
          ]}
          className="w-full sm:w-[160px]"
        />

        <div className="flex min-w-0 flex-wrap items-center gap-1 sm:ml-auto">
          <Button
            size="sm"
            variant={wrap ? "secondary" : "ghost"}
            icon="wrap_text"
            aria-pressed={wrap}
            onClick={() => setWrap((value) => !value)}
          >
            Wrap
          </Button>
          <Button
            size="sm"
            variant={showTimestamps ? "secondary" : "ghost"}
            icon="schedule"
            aria-pressed={showTimestamps}
            onClick={() => setShowTimestamps((value) => !value)}
          >
            Timestamps
          </Button>
          <Button size="sm" variant="ghost" icon="content_copy" onClick={handleCopyVisible} aria-label="Copy visible log lines">
            <span className="hidden sm:inline">{visibleCopied ? "Copied" : "Copy visible"}</span>
            <span className="sm:hidden">{visibleCopied ? "Copied" : "Copy"}</span>
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-3 border-b border-w-8 pb-2 font-mono text-[11px] uppercase tracking-[0.02em] text-label">
        <span className="inline-flex items-center gap-1.5">
          <span className={`size-1.5 ${connectionState.dot}`} />
          {connectionState.label}
        </span>
        <span className="text-faint">|</span>
        <span className="normal-case tracking-normal text-muted">
          {formatCount(filtered.length)}
          {isFiltering ? ` of ${formatCount(entries.length)}` : ""} lines
        </span>
        {paused ? <span className="normal-case tracking-normal text-warning">Stream paused</span> : null}
        {newLines > 0 ? (
          <span className="normal-case tracking-normal text-warning">{formatCount(newLines)} buffered</span>
        ) : null}
        {streamError ? (
          <span className="normal-case tracking-normal text-danger" role="alert">
            {streamError}
          </span>
        ) : null}
      </div>

      <div className="relative min-h-0 flex-1 border border-w-10 bg-well">
        {entries.length === 0 ? (
          <div className="flex h-full items-center justify-center px-6">
            <div className="flex max-w-md flex-col items-center gap-2 border border-dashed border-w-16 ui-empty px-8 py-8 text-center">
              <span className="material-symbols-outlined text-[22px] text-icon">terminal</span>
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">
                {"// NO CONSOLE OUTPUT"}
              </p>
              <p className="text-[13px] text-muted">
                Server console output appears here as soon as the router logs something. Waiting for the stream.
              </p>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-full items-center justify-center px-6">
            <div className="flex max-w-md flex-col items-center gap-2 border border-dashed border-w-16 ui-empty px-8 py-8 text-center">
              <span className="material-symbols-outlined text-[22px] text-icon">search_off</span>
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">
                {"// NO MATCHES"}
              </p>
              <p className="text-[13px] text-muted">No line matches the current search and filters.</p>
            </div>
          </div>
        ) : (
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            onMouseUp={holdForSelection}
            onKeyUp={holdForSelection}
            role="log"
            aria-label="Console log lines"
            aria-live="off"
            tabIndex={0}
            className="custom-scrollbar h-full overflow-y-auto overflow-x-hidden outline-none"
          >
            {virtual ? (
              <div className="relative" style={{ height: totalHeight }}>
                {visible.map((entry, index) => (
                  <VirtualLogRow
                    key={entry.id}
                    entry={entry}
                    top={(startIndex + index) * rowHeight}
                    rowHeight={rowHeight}
                    showTimestamp={showTimestamps}
                    wrap={wrap}
                    query={query}
                    onCopy={handleCopyLine}
                    copied={copiedIdRef.current === entry.id}
                  />
                ))}
              </div>
            ) : (
              visible.map((entry) => (
                <div
                  key={entry.id}
                  className="group/log grid grid-cols-[auto_auto_auto_1fr_auto] items-start gap-2 border-b border-w-5 px-3 py-0.5 font-mono text-[11.5px] leading-[19px] hover:bg-w-2"
                >
                  <LogRowContent
                    entry={entry}
                    showTimestamp={showTimestamps}
                    query={query}
                    onCopy={handleCopyLine}
                    copied={copiedIdRef.current === entry.id}
                  />
                </div>
              ))
            )}
          </div>
        )}

        {!follow && filtered.length > 0 ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
            <button
              type="button"
              onClick={scrollToLatest}
              className="pointer-events-auto inline-flex h-7 items-center gap-1.5 border border-w-10 bg-surface-2 px-3 font-mono text-[11px] text-foreground shadow-[var(--shadow-popup)] hover:bg-w-10"
            >
              <span className="material-symbols-outlined text-[14px]">arrow_downward</span>
              {newLines > 0
                ? `${formatCount(newLines)} new line${newLines === 1 ? "" : "s"} - Jump to latest`
                : "Jump to latest"}
            </button>
          </div>
        ) : null}
      </div>

      <p className="font-mono text-[10px] uppercase tracking-[0.02em] text-faint">
        {"/ search"}
        <span className="mx-2">|</span>esc clear
        <span className="mx-2">|</span>end jump to latest
        <span className="mx-2">|</span>client buffer {formatCount(CLIENT_LOG_LIMIT)} lines
      </p>

      <ConfirmModal
        isOpen={confirmClear}
        onClose={() => setConfirmClear(false)}
        onConfirm={handleClear}
        title="Clear console logs"
        message="This clears the server-side console buffer for everyone connected to this router. This cannot be undone."
        confirmText="Clear logs"
        loading={clearing}
      />
      </div>
      </PageHeader>
    </div>
  );
}
