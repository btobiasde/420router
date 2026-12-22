"use client";

import {
  Children,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/shared/utils/cn";

const POPUP_GAP = 4;
const VIEWPORT_MARGIN = 8;
const TYPEAHEAD_RESET_MS = 600;

const triggerBase =
  "flex h-8 w-full items-center justify-between gap-2 rounded-none border border-w-10 bg-w-2 px-2.5 text-left text-[13px] text-foreground " +
  "transition-[background-color,border-color,color,opacity] duration-150 ease-terminal " +
  "hover:border-w-16 focus-visible:border-w-40 focus-visible:outline-none " +
  "disabled:cursor-not-allowed disabled:opacity-50";

function normalizeOptions(children, options) {
  const list = [];
  const push = (value, label, disabled, key) => {
    list.push({ value: String(value ?? ""), label, disabled: Boolean(disabled), key: key ?? `${value}-${list.length}` });
  };

  if (options && options.length) {
    options.forEach((option, index) => {
      if (option == null) return;
      if (isValidElement(option)) {
        push(option.props.value, option.props.children, option.props.disabled, option.key ?? index);
      } else if (typeof option === "object") {
        push(option.value, option.label ?? option.value, option.disabled, option.key ?? index);
      } else {
        push(option, String(option), false, index);
      }
    });
  }

  Children.forEach(children, (child, index) => {
    if (!isValidElement(child)) return;
    if (child.type === "option") {
      push(child.props.value, child.props.children, child.props.disabled, child.key ?? `c${index}`);
    } else if (child.type === "optgroup") {
      Children.forEach(child.props.children, (groupChild, groupIndex) => {
        if (!isValidElement(groupChild) || groupChild.type !== "option") return;
        push(groupChild.props.value, groupChild.props.children, groupChild.props.disabled, groupChild.key ?? `g${index}-${groupIndex}`);
      });
    }
  });

  return list;
}

function renderLabel(label) {
  if (typeof label === "string" || typeof label === "number") return String(label);
  return label;
}

function SelectRoot(
  {
    label,
    options,
    children,
    value,
    onChange,
    placeholder = "Select an option",
    error,
    hint,
    disabled = false,
    required = false,
    className,
    selectClassName,
    id,
    name,
    "aria-label": ariaLabel,
    "aria-labelledby": ariaLabelledBy,
    ...props
  },
  forwardedRef
) {
  const autoId = useId();
  const triggerId = id || `${autoId}-trigger`;
  const listboxId = `${autoId}-listbox`;
  const labelId = label ? `${autoId}-label` : undefined;

  const triggerRef = useRef(null);
  const popupRef = useRef(null);
  const optionRefs = useRef([]);
  const typeahead = useRef({ buffer: "", at: 0 });
  const closeTimer = useRef(null);

  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [position, setPosition] = useState(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const opts = useMemo(() => normalizeOptions(children, options), [children, options]);
  const stringValue = value == null ? "" : String(value);
  const selectedIndex = opts.findIndex((option) => option.value === stringValue);
  const selected = selectedIndex >= 0 ? opts[selectedIndex] : null;

  useEffect(() => {
    setMounted(true);
    return () => window.clearTimeout(closeTimer.current);
  }, []);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const popupHeight = popupRef.current?.offsetHeight || Math.min(opts.length * 32 + 8, 296);
    const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN;
    const spaceAbove = rect.top - VIEWPORT_MARGIN;
    const placeAbove = spaceBelow < popupHeight && spaceAbove > spaceBelow;
    const maxHeight = Math.max(96, Math.min(296, placeAbove ? spaceAbove : spaceBelow) - POPUP_GAP);
    setPosition({
      left: Math.min(Math.max(VIEWPORT_MARGIN, rect.left), window.innerWidth - rect.width - VIEWPORT_MARGIN),
      width: rect.width,
      maxHeight,
      top: placeAbove ? undefined : rect.bottom + POPUP_GAP,
      bottom: placeAbove ? window.innerHeight - rect.top + POPUP_GAP : undefined,
    });
  }, [opts.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return undefined;
    const handle = () => updatePosition();
    window.addEventListener("resize", handle);
    window.addEventListener("scroll", handle, true);
    return () => {
      window.removeEventListener("resize", handle);
      window.removeEventListener("scroll", handle, true);
    };
  }, [open, updatePosition]);

  const openPopup = () => {
    if (disabled) return;
    window.clearTimeout(closeTimer.current);
    setClosing(false);
    setOpen(true);
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : opts.findIndex((option) => !option.disabled));
  };

  const closePopup = (restoreFocus = true) => {
    if (!open) return;
    setClosing(true);
    setOpen(false);
    closeTimer.current = window.setTimeout(() => setClosing(false), 100);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const selectOption = (option) => {
    if (!option || option.disabled) return;
    onChange?.({ target: { value: option.value, name } });
    closePopup();
  };

  useEffect(() => {
    if (!open) return undefined;
    const handlePointer = (event) => {
      if (triggerRef.current?.contains(event.target)) return;
      if (popupRef.current?.contains(event.target)) return;
      closePopup(false);
    };
    document.addEventListener("mousedown", handlePointer);
    return () => document.removeEventListener("mousedown", handlePointer);
  });

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const node = optionRefs.current[activeIndex];
    node?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const handleTriggerKeyDown = (event) => {
    if (disabled) return;
    const key = event.key;
    if (!open) {
      if (key === "ArrowDown" || key === "ArrowUp" || key === "Enter" || key === " ") {
        event.preventDefault();
        openPopup();
        return;
      }
      if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const index = opts.findIndex((option) => !option.disabled && String(renderLabel(option.label)).toLowerCase().startsWith(key.toLowerCase()));
        if (index >= 0) {
          event.preventDefault();
          setActiveIndex(index);
          openPopup();
        }
      }
      return;
    }
    if (key === "Escape") {
      event.preventDefault();
      closePopup();
      return;
    }
    if (key === "Tab") {
      closePopup(false);
      return;
    }
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      selectOption(opts[activeIndex]);
      return;
    }
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      const dir = key === "ArrowDown" ? 1 : -1;
      let next = activeIndex;
      for (let step = 0; step < opts.length; step += 1) {
        next = (next + dir + opts.length) % opts.length;
        if (!opts[next].disabled) break;
      }
      setActiveIndex(next);
      return;
    }
    if (key === "Home" || key === "End") {
      event.preventDefault();
      setActiveIndex(key === "Home" ? 0 : opts.length - 1);
      return;
    }
    if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      const buffer = now - typeahead.current.at > TYPEAHEAD_RESET_MS ? key : typeahead.current.buffer + key;
      typeahead.current = { buffer, at: now };
      const index = opts.findIndex((option) => !option.disabled && String(renderLabel(option.label)).toLowerCase().startsWith(buffer.toLowerCase()));
      if (index >= 0) setActiveIndex(index);
    }
  };

  const triggerLabel = selected ? renderLabel(selected.label) : placeholder;

  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      {label && (
        <label id={labelId} htmlFor={triggerId} className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">
          {label}
          {required && <span className="ml-0.5 text-danger">*</span>}
        </label>
      )}
      <button
        ref={(node) => {
          triggerRef.current = node;
          if (typeof forwardedRef === "function") forwardedRef(node);
          else if (forwardedRef) forwardedRef.current = node;
        }}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy || (label && !ariaLabel ? labelId : undefined)}
        aria-invalid={error ? true : undefined}
        aria-required={required || undefined}
        disabled={disabled}
        onClick={() => (open ? closePopup() : openPopup())}
        onKeyDown={handleTriggerKeyDown}
        data-open={open ? "" : undefined}
        className={cn(triggerBase, error && "border-danger", selectClassName)}
        {...props}
      >
        <span className={cn("min-w-0 flex-1 truncate", !selected && "text-faint")}>{triggerLabel}</span>
        <span className="material-symbols-outlined shrink-0 text-[14px] text-icon">
          unfold_more
        </span>
      </button>
      {name && <input type="hidden" name={name} value={stringValue} />}
      {error && (
        <p className="flex items-center gap-1 text-[11px] text-danger">
          <span className="material-symbols-outlined text-[13px]">error</span>
          {error}
        </p>
      )}
      {hint && !error && <p className="text-[11px] text-faint">{hint}</p>}

      {mounted && (open || closing) && position
        ? createPortal(
            <div
              ref={popupRef}
              className={cn(
                "fixed z-[95] flex flex-col border border-w-16 bg-surface-2 py-1 shadow-[var(--shadow-popup)]",
                open ? "popup-enter" : "popup-leave"
              )}
              style={{
                left: position.left,
                width: position.width,
                minWidth: position.width,
                maxHeight: position.maxHeight,
                top: position.top,
                bottom: position.bottom,
                transformOrigin: position.bottom ? "bottom center" : "top center",
              }}
            >
              <ul
                id={listboxId}
                role="listbox"
                aria-labelledby={ariaLabel ? undefined : labelId}
                aria-label={ariaLabel}
                tabIndex={-1}
                className="min-h-0 flex-1 overflow-y-auto custom-scrollbar outline-none"
              >
                {opts.map((option, index) => {
                  const isSelected = option.value === stringValue;
                  const isActive = index === activeIndex;
                  return (
                    <li
                      key={option.key}
                      ref={(node) => { optionRefs.current[index] = node; }}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={option.disabled || undefined}
                      onMouseEnter={() => !option.disabled && setActiveIndex(index)}
                      onClick={() => selectOption(option)}
                      className={cn(
                        "flex h-8 cursor-pointer items-center gap-2 pl-2.5 pr-2 text-[13px]",
                        "transition-[background-color,color] duration-150 ease-terminal",
                        option.disabled && "cursor-not-allowed text-faint",
                        !option.disabled && isActive && "bg-w-8 text-foreground",
                        !option.disabled && !isActive && "text-w-90"
                      )}
                    >
                      <span className="flex size-3.5 shrink-0 items-center justify-center">
                        {isSelected && <span className="material-symbols-outlined text-[14px] text-foreground">check</span>}
                      </span>
                      <span className="truncate">{renderLabel(option.label)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

const Select = forwardRef(SelectRoot);

export default Select;
