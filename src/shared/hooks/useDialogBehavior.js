"use client";

import { useEffect, useRef } from "react";

const stack = [];
let lockCount = 0;
let savedBodyOverflow = "";
let savedRegionOverflow = "";

function getScrollRegion() {
  return document.querySelector("[data-app-scroll]");
}

function lockScroll() {
  if (lockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const region = getScrollRegion();
    savedRegionOverflow = region ? region.style.overflow : "";
    if (region) region.style.overflow = "hidden";
  }
  lockCount += 1;
}

function unlockScroll() {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
    const region = getScrollRegion();
    if (region) region.style.overflow = savedRegionOverflow;
  }
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function useDialogBehavior({ isOpen, onClose, panelRef, initialFocusRef }) {
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const id = Symbol("dialog");
    stack.push(id);
    lockScroll();

    const panel = panelRef.current;
    const previouslyFocused = document.activeElement;

    const getFocusable = () =>
      Array.from(panel?.querySelectorAll(FOCUSABLE_SELECTOR) || []).filter(
        (el) => el.getClientRects().length > 0 && !el.hidden
      );

    const focusFirst = () => {
      const target = initialFocusRef?.current || getFocusable()[0];
      if (target && typeof target.focus === "function") target.focus();
      else panel?.focus();
    };

    const timer = window.setTimeout(focusFirst, 0);

    const handleKeyDown = (event) => {
      if (stack[stack.length - 1] !== id) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== "Tab") return;

      const items = getFocusable();
      if (!items.length) {
        event.preventDefault();
        panel?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];

      if (!panel?.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", handleKeyDown);
      const index = stack.lastIndexOf(id);
      if (index >= 0) stack.splice(index, 1);
      unlockScroll();
      if (previouslyFocused instanceof HTMLElement && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, [isOpen, panelRef, initialFocusRef]);
}
