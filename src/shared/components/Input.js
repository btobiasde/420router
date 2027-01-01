"use client";

import { useId } from "react";
import { cn } from "@/shared/utils/cn";

export default function Input({
  label,
  type = "text",
  placeholder,
  value,
  onChange,
  error,
  hint,
  icon,
  disabled = false,
  required = false,
  className,
  inputClassName,
  ...props
}) {
  const autoId = useId();
  const inputId = props.id || autoId;
  const noteId = error || hint ? `${inputId}-note` : undefined;

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      {label && (
        <label htmlFor={inputId} className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">
          {label}
          {required && <span className="text-danger ml-0.5">*</span>}
        </label>
      )}
      <div className="relative">
        {icon && (
          <div className="absolute inset-y-0 left-0 flex items-center pl-2.5 pointer-events-none text-icon">
            <span className="material-symbols-outlined text-[14px]">{icon}</span>
          </div>
        )}
        <input
          type={type}
          placeholder={placeholder}
          value={value}
          onChange={onChange}
          disabled={disabled}
          className={cn(
            "w-full h-8 px-2.5 text-[13px] text-foreground bg-well rounded-none",
            "border border-w-10 placeholder:text-faint",
            "transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
            "hover:border-w-16 focus:border-w-40 focus:outline-none",
            "focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70",
            "disabled:opacity-50 disabled:cursor-not-allowed",
            icon && "pl-8",
            error && "border-danger hover:border-danger focus:border-danger",
            inputClassName
          )}
          aria-invalid={error ? true : undefined}
          aria-describedby={noteId}
          {...props}
          id={inputId}
        />
      </div>
      {error && (
        <p id={noteId} role="alert" className="text-[11px] text-danger flex items-center gap-1">
          <span className="material-symbols-outlined text-[13px]">error</span>
          {error}
        </p>
      )}
      {hint && !error && (
        <p id={noteId} className="text-[11px] text-muted">{hint}</p>
      )}
    </div>
  );
}
