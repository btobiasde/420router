"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Badge, BrandMark, Button, Card, EmptyState, Skeleton } from "@/shared/components/ui";
import { APP_CONFIG, GITHUB_CONFIG } from "@/shared/constants/config";
import { bugReportUrl, displayVersion, featureRequestUrl } from "@/shared/utils/bugReport";

const PAGE_SIZE = 10;

const CREDITS = [
  { name: "9Router", author: "decolua and contributors", note: "The project 420router is based on", href: "https://github.com/decolua/9router" },
  { name: "9router_wyx0", author: "Wisyam", note: "Parts of the code", href: "https://github.com/Wisyam/9router_wyx0" },
];

const PRIMARY_LINK =
  "tick-corners tick-out inline-flex h-8 select-none items-center justify-center gap-1.5 border px-3 text-[13px] font-medium tracking-[-0.13px] text-accent-foreground [--plate:var(--color-accent)] transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:[--plate:var(--color-accent-strong)] active:[--plate:var(--color-accent-press)] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 focus:outline-none";

function LinkRow({ id, icon, href, title, note }) {
  return (
    <li id={id} className="scroll-mt-4">
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-h-11 items-center gap-3 px-4 py-3 transition-[background-color,color] duration-150 ease-terminal hover:bg-w-2 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
      >
        {icon ? <span className="material-symbols-outlined shrink-0 text-[16px] text-icon" aria-hidden="true">{icon}</span> : null}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-foreground">{title}</span>
          <span className="block text-[12px] text-w-70">{note}</span>
        </span>
        <span className="material-symbols-outlined shrink-0 text-[16px] text-icon" aria-hidden="true">arrow_outward</span>
      </a>
    </li>
  );
}

LinkRow.propTypes = {
  id: PropTypes.string,
  icon: PropTypes.string,
  href: PropTypes.string.isRequired,
  title: PropTypes.string.isRequired,
  note: PropTypes.string.isRequired,
};

function sameVersion(a, b) {
  const left = String(a || "").replace(/^v+/i, "");
  const right = String(b || "").replace(/^v+/i, "");
  return !!left && !!right && (left === right || left.split("-")[0] === right.split("-")[0]);
}

function VersionEntry({ entry, isCurrent, open, onToggle }) {
  const panelId = `version-panel-${entry.version}`;
  return (
    <li className="border-b border-w-5 last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className="flex min-h-11 w-full items-center gap-2.5 px-4 py-2.5 text-left transition-[background-color,color] duration-150 ease-terminal hover:bg-w-2 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
      >
        <span className="min-w-0 flex-1 truncate font-mono text-[13px] tabular-nums text-foreground" title={displayVersion(entry.version)}>
          {displayVersion(entry.version)}
        </span>
        {isCurrent && <Badge variant="primary" dot>Running</Badge>}
        {entry.date && <span className="shrink-0 font-mono text-[12px] tabular-nums text-w-70">{entry.date}</span>}
        <span className="material-symbols-outlined shrink-0 text-[16px] text-icon" aria-hidden="true">
          {open ? "expand_less" : "expand_more"}
        </span>
      </button>
      {open && (
        <div id={panelId} className="flex flex-col gap-4 border-t border-w-5 px-4 py-3">
          {entry.sections.map((section) => (
            <div key={section.title} className="flex flex-col gap-1.5">
              <p className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">{section.title}</p>
              <ul className="flex flex-col gap-1.5">
                {section.items.map((item, index) => (
                  <li key={`${section.title}-${index}`} className="flex gap-2 text-[13px] leading-5 text-w-90">
                    <span className="mt-2 size-1 shrink-0 bg-w-40" aria-hidden="true" />
                    <span className="min-w-0 break-words">
                      {item.name && <span className="font-medium text-foreground">{item.name}: </span>}
                      {item.text}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

VersionEntry.propTypes = {
  entry: PropTypes.shape({
    version: PropTypes.string.isRequired,
    date: PropTypes.string,
    sections: PropTypes.arrayOf(
      PropTypes.shape({
        title: PropTypes.string.isRequired,
        items: PropTypes.arrayOf(PropTypes.shape({ name: PropTypes.string, text: PropTypes.string.isRequired })),
      })
    ).isRequired,
  }).isRequired,
  isCurrent: PropTypes.bool,
  open: PropTypes.bool,
  onToggle: PropTypes.func.isRequired,
};

function ListSkeleton() {
  return (
    <div className="flex flex-col" role="status" aria-busy="true" aria-label="Loading versions">
      {[0, 1, 2, 3, 4].map((row) => (
        <div key={row} className="flex h-11 items-center gap-3 border-b border-w-5 px-4 last:border-b-0">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="ml-auto h-3 w-20" />
          <Skeleton className="size-4" />
        </div>
      ))}
    </div>
  );
}

export default function AboutSection({ version }) {
  const [entries, setEntries] = useState([]);
  const [total, setTotal] = useState(0);
  const [current, setCurrent] = useState(version);
  const [status, setStatus] = useState("loading");
  const [loadError, setLoadError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [openVersion, setOpenVersion] = useState(null);
  const [copied, setCopied] = useState(false);
  const [reportHref, setReportHref] = useState(() => bugReportUrl({ version }));
  const requestRef = useRef(0);

  const loadPage = useCallback(async (offset, append) => {
    const requestId = ++requestRef.current;
    if (append) setLoadingMore(true);
    else {
      setStatus("loading");
      setLoadError(false);
    }
    try {
      const res = await fetch(`/api/version/changelog?limit=${PAGE_SIZE}&offset=${offset}`);
      const body = await res.json().catch(() => null);
      if (requestId !== requestRef.current) return;
      if (!res.ok || !body?.success) throw new Error(body?.message || "Failed");
      const page = body.data?.versions || [];
      setEntries((prev) => (append ? [...prev, ...page] : page));
      if (!append && page.length) setOpenVersion((open) => open ?? page[0].version);
      setTotal(Number(body.data?.total) || 0);
      if (body.data?.current) setCurrent(body.data.current);
      setStatus("ready");
    } catch {
      if (requestId !== requestRef.current) return;
      if (append) setLoadError(true);
      else setStatus("error");
    } finally {
      if (requestId === requestRef.current) setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    loadPage(0, false);
  }, [loadPage]);

  useEffect(() => {
    setCurrent((prev) => prev || version);
  }, [version]);

  useEffect(() => {
    setReportHref(
      bugReportUrl({
        version: current,
        userAgent: navigator.userAgent,
      })
    );
  }, [current]);

  useEffect(() => {
    if (status !== "ready") return;
    const hash = window.location.hash;
    if (!hash || hash.length < 2) return;
    const target = document.getElementById(hash.slice(1));
    if (target) target.scrollIntoView({ block: "start" });
  }, [status]);

  const runningVersion = displayVersion(current || version);
  const runningDate = useMemo(() => {
    const match = entries.find((entry) => sameVersion(entry.version, current));
    return match?.date || null;
  }, [entries, current]);

  const modern = useMemo(() => entries.filter((entry) => !entry.legacy), [entries]);
  const legacy = useMemo(() => entries.filter((entry) => entry.legacy), [entries]);
  const hasMore = entries.length < total;

  const copyVersion = async () => {
    try {
      await navigator.clipboard.writeText(runningVersion);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const renderEntries = (list) =>
    list.map((entry) => (
      <VersionEntry
        key={entry.version}
        entry={entry}
        isCurrent={sameVersion(entry.version, current)}
        open={openVersion === entry.version}
        onToggle={() => setOpenVersion((prev) => (prev === entry.version ? null : entry.version))}
      />
    ));

  return (
    <>
      <Card padding="none" id="version" className="scroll-mt-4">
        <div className="flex flex-wrap items-start gap-3 px-4 py-4">
          <BrandMark className="size-6 shrink-0 text-foreground" />
          <div className="min-w-0 flex-1">
            <span className="ui-display block text-[18px] leading-6 tracking-[-0.025em] text-foreground">{APP_CONFIG.name}</span>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="font-mono text-[20px] leading-7 tabular-nums text-foreground" title={runningVersion}>{runningVersion}</span>
              <button
                type="button"
                onClick={copyVersion}
                aria-label={copied ? "Version copied" : "Copy version"}
                title={copied ? "Copied" : "Copy version"}
                className="inline-flex size-8 shrink-0 items-center justify-center border border-w-10 bg-background text-w-90 transition-[background-color,border-color,color] duration-150 ease-terminal hover:border-w-16 hover:bg-surface hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">{copied ? "check" : "content_copy"}</span>
              </button>
            </div>
            <p className="mt-1 text-[12px] text-w-70">
              {runningDate ? `Released ${runningDate}` : "Your router, running now"}
            </p>
          </div>
        </div>
        <ul className="divide-y divide-w-5 border-t border-w-10">
          <LinkRow id="report-bug" icon="bug_report" href={reportHref} title="Report a bug" note="Found one? Open an issue on GitHub, your version is filled in. Leave out API keys and account names." />
          <LinkRow icon="lightbulb" href={featureRequestUrl()} title="Suggest a feature" note="Tell us what would make the router better." />
        </ul>
      </Card>

      <Card title="GitHub" padding="none" id="github" className="scroll-mt-4">
        <ul className="divide-y divide-w-5">
          <LinkRow icon="code" href={GITHUB_CONFIG.repoUrl} title="Source code" note={GITHUB_CONFIG.repoUrl.replace("https://", "")} />
          <LinkRow icon="history" href={GITHUB_CONFIG.changelogUrl} title="Public versions" note="What changed in each version of the public repository." />
          <LinkRow icon="menu_book" href={GITHUB_CONFIG.docsUrl} title="Docs" note="Guides for setup, limits, caching and more." />
          <LinkRow icon="balance" href={GITHUB_CONFIG.licenseUrl} title="License" note="MIT" />
        </ul>
      </Card>

      <Card title="What's new" padding="none" id="whats-new" className="scroll-mt-4">
        {status === "loading" && <ListSkeleton />}
        {status === "error" && (
          <div className="flex flex-col items-start gap-3 px-4 py-5">
            <p className="text-[13px] text-w-70">The changelog could not be loaded. Check the connection to the router and try again.</p>
            <Button variant="secondary" size="sm" icon="refresh" onClick={() => loadPage(0, false)}>Try again</Button>
          </div>
        )}
        {status === "ready" && entries.length === 0 && (
          <EmptyState
            icon="history"
            title="No changelog found"
            description="This build has no changelog file. The running version is still shown above."
            action={(
              <a href={GITHUB_CONFIG.changelogUrl} target="_blank" rel="noopener noreferrer" className={PRIMARY_LINK}>
                <span className="material-symbols-outlined text-[14px]" aria-hidden="true">arrow_outward</span>
                Versions on GitHub
              </a>
            )}
          />
        )}
        {status === "ready" && entries.length > 0 && (
          <>
            <ul>{renderEntries(modern)}</ul>
            {legacy.length > 0 && (
              <>
                <div className="border-t border-w-10 px-4 pb-2 pt-3">
                  <p className="font-mono text-[11px] uppercase tracking-[0.02em] text-label">Before 420router</p>
                </div>
                <ul className="border-t border-w-10">{renderEntries(legacy)}</ul>
              </>
            )}
            {hasMore && (
              <div className="flex flex-wrap items-center gap-3 border-t border-w-10 px-4 py-3">
                <Button variant="secondary" size="sm" icon="expand_more" loading={loadingMore} onClick={() => loadPage(entries.length, true)}>
                  Show older versions
                </Button>
                {loadError && <span className="text-[12px] text-w-70" role="alert">Older versions could not be loaded. Try again.</span>}
              </div>
            )}
          </>
        )}
      </Card>

      <Card title="Credits" padding="none">
        <ul className="divide-y divide-w-5">
          {CREDITS.map((credit) => (
            <LinkRow key={credit.name} href={credit.href} title={credit.name} note={`${credit.note}, by ${credit.author}`} />
          ))}
        </ul>
      </Card>
    </>
  );
}

AboutSection.propTypes = { version: PropTypes.string.isRequired };
