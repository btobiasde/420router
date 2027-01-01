"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import PropTypes from "prop-types";
import ProviderIcon from "@/shared/components/ProviderIcon";
import HeaderMenu from "@/shared/components/HeaderMenu";
import ThemeToggle from "@/shared/components/ThemeToggle";
import { useHeaderSearchStore } from "@/store/headerSearchStore";
import { getPageInfo, getSectionTabs } from "@/shared/constants/navigation";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import { fetchJson, invalidateClientFetch } from "@/shared/services/clientFetchCache";
import useSettingsStore from "@/store/settingsStore";
import { rememberNodeIcons } from "@/shared/utils/providerIcon";
import { cn } from "@/shared/utils/cn";

const PALETTE_PRELOAD_MS = 600;
const loadPalette = () => import("@/shared/components/CommandPalette");
const CommandPalette = dynamic(loadPalette, { ssr: false });
const EDITOR_SELECTOR = ".monaco-editor, [data-monaco-editor], .inputarea";

function usePaletteShortcut(onToggle) {
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      if (String(event.key || "").toLowerCase() !== "k") return;
      if (document.activeElement?.closest?.(EDITOR_SELECTOR)) return;
      event.preventDefault();
      onToggle();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onToggle]);
}

function useProviderName(ready) {
  const [names, setNames] = useState({});
  useEffect(() => {
    if (!ready) return undefined;
    let cancelled = false;
    fetchJson("/api/provider-nodes").then((data) => {
      if (cancelled || !data) return;
      rememberNodeIcons(data.nodes);
      const map = {};
      for (const node of data.nodes || []) {
        if (node?.id && node?.name) map[node.id] = node.name;
      }
      setNames(map);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [ready]);
  return useCallback((providerId) => names[providerId] || AI_PROVIDERS[providerId]?.name || providerId, [names]);
}

function SectionTabs({ tabs, className }) {
  return (
    <nav aria-label="Section" className={cn("no-scrollbar flex min-w-0 items-stretch overflow-x-auto", className)}>
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.active ? "page" : undefined}
          className={cn(
            "relative flex shrink-0 items-center px-3 text-[13px] font-medium transition-[background-color,color] duration-150 ease-terminal",
            "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5",
            tab.active ? "text-foreground after:bg-foreground" : "text-w-70 hover:text-foreground"
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

SectionTabs.propTypes = {
  tabs: PropTypes.array.isRequired,
  className: PropTypes.string,
};

export default function Header({ onMenuClick, showMenuButton = true }) {
  const pathname = usePathname();
  const [displayName, setDisplayName] = useState("");
  const [loginMethod, setLoginMethod] = useState("");
  const [role, setRole] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteUsed, setPaletteUsed] = useState(false);

  const togglePalette = useCallback(() => {
    setPaletteUsed(true);
    setPaletteOpen((value) => !value);
  }, []);
  usePaletteShortcut(togglePalette);

  useEffect(() => {
    const timer = window.setTimeout(() => loadPalette().catch(() => {}), PALETTE_PRELOAD_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const providerName = useProviderName(role === "admin" || role === "operator");
  const pageInfo = useMemo(() => {
    const features = {};
    if (pathname === "/dashboard/translator") features.translator = true;
    return getPageInfo(pathname, { role: role || "admin", features, providerName });
  }, [pathname, role, providerName]);
  const { title, icon, description, breadcrumbs } = pageInfo;
  const translator = useSettingsStore((state) => state.settings?.enableTranslator === true) || pathname === "/dashboard/translator";
  const tabs = useMemo(
    () => (breadcrumbs.length ? [] : getSectionTabs(pathname, role, { translator })),
    [breadcrumbs.length, pathname, role, translator]
  );
  const reserveTabs = !role && breadcrumbs.length === 0 && getSectionTabs(pathname, "admin", { translator }).length > 0;

  useEffect(() => {
    let cancelled = false;

    async function loadAuthStatus() {
      try {
        const data = await fetchJson("/api/auth/status");
        if (!data) return;
        if (!cancelled) {
          setDisplayName(data?.displayName || data?.samlName || data?.samlEmail || data?.oidcName || data?.oidcEmail || "");
          setLoginMethod(data?.loginMethod || "");
          setRole(data?.role === "admin" || data?.role === "operator" ? data.role : "user");
        }
      } catch {
        if (!cancelled) {
          setDisplayName("");
          setLoginMethod("");
        }
      }
    }

    loadAuthStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLogout = async () => {
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (res.ok) {
        invalidateClientFetch();
        window.location.assign("/login");
      }
    } catch (err) {
      console.error("Failed to logout:", err);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-w-10 bg-[var(--color-ground)]/80 px-4 backdrop-blur-lg lg:px-6">
        <div className="flex items-center gap-3 lg:hidden shrink-0">
          {showMenuButton && (
            <button
              onClick={onMenuClick}
              aria-label="Open navigation"
              className="flex size-8 items-center justify-center text-muted hover:bg-w-5 hover:text-foreground transition-[background-color,border-color,color,opacity] duration-150 ease-terminal"
            >
              <span className="material-symbols-outlined text-[20px]">menu</span>
            </button>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col self-stretch justify-center">
          {tabs.length > 0 ? (
            <>
              <SectionTabs tabs={tabs} className="-ml-3 hidden flex-1 lg:flex" />
              <span className="truncate text-sm font-medium leading-5 tracking-tight text-foreground lg:hidden">{title}</span>
            </>
          ) : breadcrumbs.length > 0 ? (
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              {breadcrumbs.map((crumb, index) => (
                <div
                  key={`${crumb.label}-${crumb.href || "current"}`}
                  className={`items-center gap-1.5 sm:gap-2 min-w-0 ${
                    index < breadcrumbs.length - 1 ? "hidden sm:flex shrink-0" : "flex flex-1"
                  }`}
                >
                  {index > 0 && (
                    <span className="material-symbols-outlined text-faint text-base hidden sm:inline">
                      chevron_right
                    </span>
                  )}
                  {crumb.href ? (
                    <Link
                      href={crumb.href}
                      className="text-[13px] text-muted hover:text-foreground transition-[background-color,border-color,color,opacity] duration-150 ease-terminal truncate"
                    >
                      {crumb.label}
                    </Link>
                  ) : (
                    <div className="flex items-center gap-2 min-w-0">
                      {crumb.providerId && (
                        <ProviderIcon
                          providerId={crumb.providerId}
                          alt={crumb.label}
                          size={24}
                          className="object-contain rounded-none max-w-[24px] max-h-[24px] sm:max-w-[28px] sm:max-h-[28px] shrink-0"
                          fallbackText={crumb.label.slice(0, 2).toUpperCase()}
                        />
                      )}
                      <span
                        className="truncate text-sm font-medium leading-5 tracking-tight text-foreground"
                        aria-current="page"
                        title={description || undefined}
                      >
                        {crumb.label}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : title ? (
            <div className="flex items-center gap-2 min-w-0">
              {icon && (
                <span className="material-symbols-outlined text-icon text-[18px]">
                  {icon}
                </span>
              )}
              <span
                className="truncate text-sm font-medium leading-5 tracking-tight text-foreground"
                title={description || undefined}
              >
                {title}
              </span>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {displayName && (loginMethod === "OIDC" || loginMethod === "SAML") && (
            <div
              className="hidden sm:flex items-center max-w-[220px] h-8 gap-2 border border-w-10 px-2.5 font-mono text-[13px] uppercase leading-none tracking-[0.02em] transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-20"
              title={displayName}
            >
              <span className="truncate text-w-70">{displayName}</span>
              <span className="shrink-0 text-foreground">
                {loginMethod}
              </span>
            </div>
          )}
          <HeaderSearch />
          <button
            type="button"
            onClick={togglePalette}
            onPointerEnter={() => { loadPalette().catch(() => {}); }}
            aria-label="Search"
            className="tick-corners flex h-8 items-center justify-center gap-2 rounded-none border border-w-10 bg-transparent px-2.5 font-mono text-[13px] leading-none tracking-[0.02em] text-w-70 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-20 hover:text-foreground"
          >
            <span className="material-symbols-outlined text-[16px] text-icon" aria-hidden="true">search</span>
            <span className="hidden text-[12px] uppercase tracking-[0.02em] sm:inline">Search</span>
            <kbd className="hidden items-center gap-0.5 border border-w-10 px-1 font-mono text-[10px] leading-4 text-faint sm:inline-flex">
              <span className="hidden lg:inline">Ctrl</span>
              <span className="lg:hidden">⌘</span>
              <span>K</span>
            </kbd>
          </button>
          <ThemeToggle variant="chip" />
          <HeaderMenu role={role} onLogout={handleLogout} />
        </div>
      </header>
      {tabs.length > 0 ? <SectionTabs tabs={tabs} className="h-10 shrink-0 border-b border-w-10 px-1 lg:hidden" /> : reserveTabs ? <div aria-hidden="true" className="h-10 shrink-0 border-b border-w-10 lg:hidden" /> : null}
      {paletteUsed ? <CommandPalette role={role || "user"} open={paletteOpen} onOpenChange={setPaletteOpen} /> : null}
    </>
  );
}

function HeaderSearch() {
  const visible = useHeaderSearchStore((s) => s.visible);
  const query = useHeaderSearchStore((s) => s.query);
  const placeholder = useHeaderSearchStore((s) => s.placeholder);
  const setQuery = useHeaderSearchStore((s) => s.setQuery);

  if (!visible) return null;

  return (
    <div className="relative w-[160px] sm:w-[220px]">
      <span className="material-symbols-outlined absolute left-2 top-1/2 -translate-y-1/2 text-icon text-[14px] pointer-events-none">
        search
      </span>
      <input
        type="text"
        aria-label={placeholder || "Search"}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={placeholder}
        className="w-full h-8 pl-7 pr-7 rounded-none border border-w-10 bg-well text-[13px] text-foreground placeholder:text-faint focus:outline-none hover:border-w-16 focus:border-w-40"
      />
      {query && (
        <button
          type="button"
          onClick={() => setQuery("")}
          className="absolute right-1 top-1/2 -translate-y-1/2 text-muted hover:text-foreground p-0.5"
          aria-label="Clear search"
        >
          <span className="material-symbols-outlined text-[14px]">close</span>
        </button>
      )}
    </div>
  );
}

Header.propTypes = {
  onMenuClick: PropTypes.func,
  showMenuButton: PropTypes.bool,
};
