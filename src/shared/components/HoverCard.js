"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/shared/utils/cn";

const GAP = 6;
const MARGIN = 8;
const CLOSE_DELAY_MS = 120;

export default function HoverCard({ label, trigger, children, className, width = 320 }) {
  const id = useId();
  const triggerRef = useRef(null);
  const cardRef = useRef(null);
  const timer = useRef(null);
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState(null);

  const show = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen(true);
  }, []);
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  }, []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const anchor = triggerRef.current?.getBoundingClientRect();
      const card = cardRef.current?.getBoundingClientRect();
      if (!anchor || !card) return;
      if (anchor.bottom < 0 || anchor.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      const below = window.innerHeight - anchor.bottom - GAP - MARGIN;
      const above = anchor.top - GAP - MARGIN;
      const flip = card.height > below && above > below;
      const left = Math.min(Math.max(MARGIN, anchor.left), window.innerWidth - card.width - MARGIN);
      setStyle({
        left: Math.max(MARGIN, left),
        maxHeight: Math.max(160, flip ? above : below),
        ...(flip ? { bottom: window.innerHeight - anchor.top + GAP } : { top: anchor.bottom + GAP }),
      });
    };
    place();
    const follow = (event) => {
      if (!cardRef.current?.contains(event.target)) place();
    };
    window.addEventListener("resize", place);
    document.addEventListener("scroll", follow, true);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", follow, true);
    };
  }, [open]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={show}
        onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
        className={cn("inline-flex shrink-0 cursor-help items-center gap-1.5 whitespace-nowrap focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70", className)}
      >
        {trigger}
      </button>
      {open && createPortal(
        <div
          ref={cardRef}
          id={id}
          role="tooltip"
          onMouseEnter={show}
          onMouseLeave={hide}
          style={{ width: `min(${width}px, calc(100vw - ${MARGIN * 2}px))`, ...(style || { left: 0, top: 0, visibility: "hidden" }) }}
          className="fixed z-[80] overflow-y-auto border border-w-16 bg-surface-2 p-3 text-left shadow-[var(--shadow-popup)]"
        >
          {children}
        </div>,
        document.body
      )}
    </>
  );
}
