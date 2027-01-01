"use client";

import { useState, useEffect, useRef } from "react";
import PropTypes from "prop-types";
import { APP_CONFIG } from "@/shared/constants/config";

function MenuItem({ icon, label, onClick, trailing, danger }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex h-8 w-full items-center gap-2.5 px-2.5 text-[13px] transition-[background-color,color] duration-150 ease-terminal ${
        danger
          ? "text-danger hover:bg-danger-soft"
          : "text-w-90 hover:bg-w-8 hover:text-foreground"
      }`}
    >
      <span className={`material-symbols-outlined text-[16px] ${danger ? "" : "text-icon"}`}>
        {icon}
      </span>
      <span className="flex-1 text-left">{label}</span>
      {trailing && <span className="text-base">{trailing}</span>}
    </button>
  );
}

MenuItem.propTypes = {
  icon: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  onClick: PropTypes.func.isRequired,
  trailing: PropTypes.node,
  danger: PropTypes.bool,
};

export default function HeaderMenu({ onLogout }) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [isOpen]);

  const close = () => setIsOpen(false);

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
            <div className="flex items-center justify-between px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.02em] text-faint">
              <span>Version</span>
              <span className="text-w-70">v{APP_CONFIG.version}</span>
            </div>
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
  onLogout: PropTypes.func.isRequired,
};
