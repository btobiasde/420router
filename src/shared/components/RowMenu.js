"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import PropTypes from "prop-types";
import Button from "./Button";
import { cn } from "@/shared/utils/cn";

const ITEM_HEIGHT = 32;
const MENU_PADDING = 10;
const GAP = 4;
const MARGIN = 8;

export default function RowMenu({ label, items, disabled = false, className }) {
  const [position, setPosition] = useState(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const open = position !== null;
  const entries = items.filter(Boolean);

  const close = (restoreFocus = false) => {
    setPosition(null);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const count = entries.length;
  const place = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) {
      setPosition(null);
      return;
    }
    const height = count * ITEM_HEIGHT + MENU_PADDING;
    const below = window.innerHeight - rect.bottom - MARGIN;
    const above = rect.top - MARGIN;
    const flip = below < height && above > below;
    setPosition({
      ...(rect.right < window.innerWidth / 2 ? { left: Math.max(MARGIN, rect.left) } : { right: Math.max(MARGIN, window.innerWidth - rect.right) }),
      maxHeight: Math.max(ITEM_HEIGHT * 2, flip ? above : below),
      ...(flip ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
    });
  }, [count]);

  useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.querySelector("[role=menuitem]:not([disabled])")?.focus({ preventScroll: true });
    const onPointer = (event) => {
      if (menuRef.current?.contains(event.target) || triggerRef.current?.contains(event.target)) return;
      setPosition(null);
    };
    const onScroll = (event) => {
      if (!menuRef.current?.contains(event.target)) place();
    };
    const onResize = () => setPosition(null);
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open, place]);

  const onKeyDown = (event) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const options = [...menuRef.current.querySelectorAll("[role=menuitem]:not([disabled])")];
    const next = (options.indexOf(document.activeElement) + step + options.length) % options.length;
    options[next]?.focus();
  };

  return (
    <>
      <Button
        ref={triggerRef}
        size="xs"
        variant="ghost"
        icon="more_horiz"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? close() : place())}
        className={className}
      />
      {open && createPortal(
        <div
          ref={menuRef}
          role="menu"
          tabIndex={-1}
          aria-label={label}
          style={position}
          onKeyDown={onKeyDown}
          className="popup-enter fixed z-[60] min-w-[180px] max-w-[78vw] overflow-y-auto border border-w-16 bg-surface-2 py-1 shadow-[var(--shadow-popup)]"
        >
          {entries.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => { close(); item.onClick(); }}
              className={cn(
                "flex h-8 w-full items-center gap-2 px-2.5 text-left text-[13px] transition-ui disabled:cursor-not-allowed disabled:opacity-50",
                "focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70",
                item.danger ? "text-danger hover:bg-danger-soft" : "text-w-90 hover:bg-w-8 hover:text-foreground"
              )}
            >
              <span className={cn("material-symbols-outlined text-[16px]", !item.danger && "text-icon")} aria-hidden="true">{item.icon}</span>
              <span className="flex-1 whitespace-nowrap">{item.label}</span>
              {item.active && <span className="font-mono text-[11px] uppercase text-highlight">On</span>}
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}

RowMenu.propTypes = {
  label: PropTypes.string.isRequired,
  items: PropTypes.array.isRequired,
  disabled: PropTypes.bool,
  className: PropTypes.string,
};
