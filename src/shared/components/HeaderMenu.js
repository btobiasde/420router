"use client";

import { useState, useEffect, useRef } from "react";
import PropTypes from "prop-types";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { APP_CONFIG } from "@/shared/constants/config";
import { bugReportUrl, displayVersion } from "@/shared/utils/bugReport";

const ITEM_CLASS =
  "flex h-8 w-full items-center gap-2.5 px-2.5 text-[13px] transition-[background-color,color] duration-150 ease-terminal focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70";

function MenuItem({ icon, label, onClick, href, external, trailing, danger }) {
  const className = `${ITEM_CLASS} ${
    danger
      ? "text-danger hover:bg-danger-soft"
      : "text-w-90 hover:bg-w-8 hover:text-foreground"
  }`;
  const content = (
    <>
      <span className={`material-symbols-outlined text-[16px] ${danger ? "" : "text-icon"}`} aria-hidden="true">
        {icon}
      </span>
      <span className="flex-1 text-left">{label}</span>
      {trailing && <span className="text-base">{trailing}</span>}
    </>
  );
  if (href) {
    return (
      <a
        role="menuitem"
        href={href}
        target={external ? "_blank" : undefined}
        rel={external ? "noopener noreferrer" : undefined}
        onClick={onClick}
        className={className}
      >
        {content}
      </a>
    );
  }
  return (
    <button type="button" role="menuitem" onClick={onClick} className={className}>
      {content}
    </button>
  );
}

MenuItem.propTypes = {
  icon: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  onClick: PropTypes.func.isRequired,
  href: PropTypes.string,
  external: PropTypes.bool,
  trailing: PropTypes.node,
  danger: PropTypes.bool,
};

export default function HeaderMenu({ role, onLogout }) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key !== "Escape") return;
      setIsOpen(false);
      menuRef.current?.querySelector("button")?.focus();
    };
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleEscape);
      return () => {
        document.removeEventListener("mousedown", handleClickOutside);
        document.removeEventListener("keydown", handleEscape);
      };
    }
  }, [isOpen]);

  const close = () => setIsOpen(false);
  const pathname = usePathname();
  const version = displayVersion(APP_CONFIG.version);
  const [reportHref, setReportHref] = useState(() => bugReportUrl({ version: APP_CONFIG.version }));

  useEffect(() => {
    setReportHref(
      bugReportUrl({
        version: APP_CONFIG.version,
        page: pathname,
        userAgent: navigator.userAgent,
      })
    );
  }, [pathname]);

  return (
    <>
      <div className="relative" ref={menuRef}>
        <button
          onClick={() => setIsOpen((v) => !v)}
          aria-label="Menu"
          aria-haspopup="menu"
          aria-expanded={isOpen}
          className="tick-corners flex h-8 items-center justify-center gap-2 rounded-none border border-w-10 bg-transparent px-2.5 font-mono text-[13px] leading-none tracking-[0.02em] text-w-70 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-20"
          title="Menu"
        >
          <span className="material-symbols-outlined text-[18px]">grid_view</span>
        </button>

        {isOpen && (
          <div role="menu" aria-label="Menu" className="popup-enter absolute right-0 top-full z-50 mt-1 w-56 origin-top-right overflow-hidden border border-w-16 bg-surface-2 py-1 shadow-[var(--shadow-popup)]">
            {role === "admin" ? (
              <Link
                role="menuitem"
                href="/dashboard/profile?section=about#whats-new"
                onClick={close}
                className="flex min-h-8 items-center justify-between gap-2 px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.02em] text-faint transition-[background-color,color] duration-150 ease-terminal hover:bg-w-8 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
                title="What's new"
              >
                <span>Version</span>
                <span className="normal-case text-w-70">{version}</span>
              </Link>
            ) : (
              <div className="flex min-h-8 items-center justify-between gap-2 px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.02em] text-faint">
                <span>Version</span>
                <span className="normal-case text-w-70">{version}</span>
              </div>
            )}
            <MenuItem
              icon="bug_report"
              label="Report a bug"
              href={reportHref}
              external
              onClick={close}
            />
            <div className="my-1 border-t border-w-5" />
            <MenuItem
              icon="logout"
              label="Logout"
              danger
              onClick={() => { close(); onLogout(); }}
            />
          </div>
        )}
      </div>
    </>
  );
}

HeaderMenu.propTypes = {
  role: PropTypes.string,
  onLogout: PropTypes.func.isRequired,
};
