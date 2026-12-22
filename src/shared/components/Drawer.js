"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/shared/utils/cn";
import useDialogBehavior from "@/shared/hooks/useDialogBehavior";

export default function Drawer({
  isOpen,
  onClose,
  title,
  children,
  width = "md",
  className,
}) {
  const panelRef = useRef(null);
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(isOpen);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setVisible(true);
      setClosing(false);
      return undefined;
    }
    if (!visible) return undefined;
    setClosing(true);
    const timer = window.setTimeout(() => {
      setVisible(false);
      setClosing(false);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [isOpen, visible]);

  const widths = {
    sm: "w-full max-w-[400px]",
    md: "w-full max-w-[500px]",
    lg: "w-full max-w-[600px]",
    xl: "w-full max-w-[800px]",
    full: "w-full",
  };

  const active = isOpen && mounted;
  useDialogBehavior({ isOpen: active, onClose, panelRef });

  if (!visible || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[70]">
      <div
        className={cn("absolute inset-0 bg-scrim backdrop-blur-[2px] cursor-pointer", closing ? "scrim-leave" : "scrim-enter")}
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title || "Dialog"}
        tabIndex={-1}
        data-state={closing ? "ending" : "open"}
        className={cn(
          "drawer-panel absolute right-0 top-0 flex flex-col overflow-hidden border-l border-w-10 bg-surface text-text-main shadow-[var(--shadow-popup)] focus:outline-none",
          closing ? "drawer-leave" : "drawer-enter",
          widths[width] || widths.md,
          className
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 h-11 px-4 border-b border-w-8">
          <div className="flex min-w-0 items-center gap-2">
            {title && (
              <h2 className="truncate text-[13px] font-medium text-text-main tracking-tight">{title}</h2>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex size-7 shrink-0 items-center justify-center text-muted hover:bg-w-5 hover:text-text-main transition-[background-color,color] duration-150 ease-terminal focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 custom-scrollbar">
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}
