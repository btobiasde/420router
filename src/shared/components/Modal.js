"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/shared/utils/cn";
import useDialogBehavior from "@/shared/hooks/useDialogBehavior";
import Button from "./Button";

export default function Modal({
  isOpen,
  onClose,
  title,
  children,
  footer,
  size = "md",
  closeOnOverlay = true,
  showTrafficLights = false,
  className,
  initialFocusRef,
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

  const sizes = {
    sm: "max-w-[420px]",
    md: "max-w-[560px]",
    lg: "max-w-[760px]",
    xl: "max-w-[880px]",
    "2xl": "max-w-[640px]",
    "3xl": "max-w-[768px]",
    "6xl": "max-w-[1152px]",
    full: "max-w-[960px]",
  };

  const active = isOpen && mounted;
  useDialogBehavior({ isOpen: active, onClose, panelRef, initialFocusRef });

  if (!visible || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 sm:p-6" role="presentation">
      <div
        className={cn("absolute inset-0 bg-scrim backdrop-blur-[2px]", closing ? "scrim-leave" : "scrim-enter")}
        onClick={closeOnOverlay ? onClose : undefined}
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
          "modal-panel relative flex w-full flex-col overflow-hidden border border-w-10 bg-surface text-text-main shadow-[var(--shadow-popup)] focus:outline-none",
          closing ? "modal-leave" : "modal-enter",
          sizes[size] || sizes.md,
          className
        )}
      >
        {(title || showTrafficLights) && (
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
        )}

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 custom-scrollbar">{children}</div>

        {footer && (
          <div className="flex shrink-0 items-center justify-end gap-2 px-4 py-3 border-t border-w-8">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

export function ConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  title = "Confirm",
  message,
  confirmText = "Confirm",
  cancelText = "Cancel",
  variant = "danger",
  loading = false,
}) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={loading}>
            {cancelText}
          </Button>
          <Button variant={variant} onClick={onConfirm} loading={loading}>
            {confirmText}
          </Button>
        </>
      }
    >
      <p className="text-text-muted">{message}</p>
    </Modal>
  );
}
