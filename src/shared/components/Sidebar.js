"use client";

import BrandMark from "./BrandMark";
import { Skeleton } from "./Loading";

import { useState, useEffect } from "react";
import PropTypes from "prop-types";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/shared/utils/cn";
import { APP_CONFIG, GITHUB_CONFIG } from "@/shared/constants/config";
import { MEDIA_KINDS } from "@/shared/constants/providerIds";
import { NAV_GROUPS, ACCOUNT_HREF, isNavActive, isNavItemVisible } from "@/shared/constants/navigation";
import useSettingsStore from "@/store/settingsStore";
import { fetchJson } from "@/shared/services/clientFetchCache";

const VISIBLE_MEDIA_KINDS = ["embedding", "image", "video", "tts", "stt", "systemone"];
const COMBINED_WEB_ITEM = { id: "web", label: "Web", icon: "travel_explore", href: "/dashboard/media-providers/web" };

const MEDIA_HREF = "/dashboard/media-providers";

const itemClass = (active, indent = false) =>
  cn(
    "relative flex h-8 w-full items-center gap-2.5 text-[13px]",
    "transition-[background-color,color] duration-150 ease-terminal",
    indent ? "pl-9 pr-4" : "px-4",
    active
      ? "isolate bg-w-10 text-foreground before:absolute before:inset-y-0 before:left-0 before:z-10 before:w-0.5 before:bg-foreground"
      : "text-w-90 hover:bg-w-5 hover:text-foreground"
  );

function NavLink({ href, icon, label, active, onClick, indent = false }) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={itemClass(active, indent)}
    >
      <span className={cn("material-symbols-outlined shrink-0 text-[16px] leading-none", active ? "text-foreground" : "text-icon")}>
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </Link>
  );
}

function GroupLabel({ children }) {
  return (
    <p className="flex h-7 items-center px-4 font-mono text-[11px] leading-4 font-medium uppercase tracking-[0.02em] text-label">
      {children}
    </p>
  );
}

export default function Sidebar({ onClose }) {
  const pathname = usePathname();
  const [mediaOpen, setMediaOpen] = useState(false);
  const mediaExpanded = mediaOpen || pathname.startsWith(MEDIA_HREF);
  const [enableTranslator, setEnableTranslator] = useState(false);
  const [role, setRole] = useState("");
  const [displayName, setDisplayName] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetchJson("/api/auth/status")
      .then((data) => {
        if (cancelled || !data) return;
        setRole(data.role === "admin" || data.role === "operator" ? data.role : "user");
        setDisplayName(data?.displayName || data?.samlName || data?.samlEmail || data?.oidcName || data?.oidcEmail || "");
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (role !== "admin") return;
    useSettingsStore.getState().fetchSettings().then((data) => {
      if (data?.enableTranslator) setEnableTranslator(true);
    });
  }, [role]);

  const isActive = (item) => isNavActive(pathname, item);
  const features = { translator: enableTranslator };
  const visibleGroups = NAV_GROUPS
    .filter((group) => !group.adminOnly || role === "admin" || role === "operator")
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => isNavItemVisible(item, role, features)),
    }))
    .filter((group) => group.items.length > 0);

  const mediaActive = pathname.startsWith(MEDIA_HREF);
  const mediaItem = { href: MEDIA_HREF, label: "Media", icon: "perm_media", exact: false };
  const avatarLetter = (displayName || "A").trim().charAt(0).toUpperCase();

  const renderMedia = () => (
    <div key={MEDIA_HREF} className="flex flex-col gap-px">
      <button
        type="button"
        onClick={() => setMediaOpen((v) => !v)}
        aria-expanded={mediaExpanded}
        className={itemClass(mediaActive)}
      >
        <span className={cn("material-symbols-outlined shrink-0 text-[16px] leading-none", mediaActive ? "text-foreground" : "text-icon")}>perm_media</span>
        <span className="flex-1 text-left">Media</span>
        <span className={cn("material-symbols-outlined text-[14px] text-faint transition-transform duration-150 ease-terminal", mediaExpanded && "rotate-180")}>
          expand_more
        </span>
      </button>
      {mediaExpanded ? (
        <>
          {MEDIA_KINDS.filter((k) => VISIBLE_MEDIA_KINDS.includes(k.id)).map((kind) => (
            <NavLink
              key={kind.id}
              href={`/dashboard/media-providers/${kind.id}`}
              icon={kind.icon}
              label={kind.label}
              active={pathname.startsWith(`/dashboard/media-providers/${kind.id}`)}
              onClick={onClose}
              indent
            />
          ))}
          <NavLink
            href={COMBINED_WEB_ITEM.href}
            icon={COMBINED_WEB_ITEM.icon}
            label={COMBINED_WEB_ITEM.label}
            active={pathname.startsWith(COMBINED_WEB_ITEM.href)}
            onClick={onClose}
            indent
          />
        </>
      ) : null}
    </div>
  );

  const renderGroup = (group) => (
    <div key={group.id} className="flex flex-col gap-px">
      {group.label ? <GroupLabel>{group.label}</GroupLabel> : null}
      <div className="flex flex-col gap-px">
        {group.items.map((item) => {
          if (item.href === MEDIA_HREF) return renderMedia();
          return (
            <NavLink
              key={item.href}
              href={item.href}
              icon={item.icon}
              label={item.label}
              active={isActive(item)}
              onClick={onClose}
            />
          );
        })}
      </div>
    </div>
  );

  return (
    <aside className="relative flex h-full w-[232px] min-h-0 flex-col border-r border-w-10 bg-ground">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-w-10 px-4">
        <a
          href={GITHUB_CONFIG.repoUrl}
          target="_blank"
          rel="noopener noreferrer"
          title="420router on GitHub"
          className="flex min-w-0 items-center gap-2.5"
          onClick={onClose}
        >
          <BrandMark className="size-4 text-foreground" />
          <span className="ui-display truncate text-[16px] leading-6 font-normal tracking-[-0.025em] text-foreground">{APP_CONFIG.name}</span>
        </a>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation"
            className="flex size-7 shrink-0 items-center justify-center text-muted hover:bg-w-5 hover:text-foreground lg:hidden"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        ) : null}
      </div>

      <nav className="no-scrollbar flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto py-3">
        {role ? visibleGroups.map((group) => renderGroup(group)) : (
          <div className="flex flex-col gap-2 px-4" role="status" aria-busy="true" aria-label="Loading navigation">
            {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-6 w-full" />)}
          </div>
        )}
      </nav>

      <div className="flex shrink-0 flex-col gap-px border-t border-w-10 py-2">
        <Link
          href={ACCOUNT_HREF}
          onClick={onClose}
          aria-current={pathname === ACCOUNT_HREF || pathname.startsWith(`${ACCOUNT_HREF}/`) ? "page" : undefined}
          className="flex h-10 w-full items-center gap-[7px] pl-[11px] pr-4 text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 hover:text-foreground"
        >
          <span className="grid size-6 shrink-0 place-items-center border border-w-16 bg-surface font-mono text-[11px] text-w-90">
            {avatarLetter}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs leading-4">{displayName || "Account"}</span>
          <span className="material-symbols-outlined text-[14px] text-icon">unfold_more</span>
        </Link>
      </div>
    </aside>
  );
}

Sidebar.propTypes = {
  onClose: PropTypes.func,
};
