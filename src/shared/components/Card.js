"use client";

import { cn } from "@/shared/utils/cn";

function CardTitle({ title }) {
  if (typeof title === "string" && title && !title.startsWith("//")) {
    return (
      <h3 className="flex min-w-0 items-center gap-2 font-mono text-[11px] font-medium uppercase leading-4 tracking-[0.02em] text-w-90">
        <span className="shrink-0 font-normal" aria-hidden="true"><span className="tracking-[-2px] opacity-35">/</span>/</span><span className="truncate">{title}</span>
      </h3>
    );
  }
  return (
    <h3 className="truncate font-mono text-[11px] font-medium uppercase leading-4 tracking-[0.02em] text-w-90">{title}</h3>
  );
}

export default function Card({
  children,
  title,
  subtitle,
  icon,
  action,
  padding = "md",
  hover = false,
  elev = false,
  highlight = false,
  className,
  ...props
}) {
  const paddings = {
    none: "",
    xs: "p-2.5",
    sm: "p-3",
    md: "p-4",
    lg: "p-5",
  };

  const hasHeader = Boolean(title || action);
  const rootClass = cn(
    "rounded-none border border-w-10 bg-background",
    hover && "cursor-pointer transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 hover:bg-surface-2",
    highlight && "highlight-edge highlight-edge-glow",
    className
  );

  if (!hasHeader) {
    return (
      <div className={cn(rootClass, paddings[padding])} {...props}>
        {children}
      </div>
    );
  }

  return (
    <div className={rootClass} {...props}>
      <div className="flex min-h-11 items-center gap-3 border-b border-w-10 px-4 py-1.5">
        <div className="flex min-w-0 items-center gap-3">
          {icon && (
            <span className="material-symbols-outlined text-[16px] text-icon">{icon}</span>
          )}
          <div className="min-w-0">
            {title && <CardTitle title={title} />}
            {subtitle && (
              <p className="truncate text-[12px] text-muted">{subtitle}</p>
            )}
          </div>
        </div>
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </div>
      <div className={paddings[padding]}>{children}</div>
    </div>
  );
}

Card.Section = function CardSection({ children, className, ...props }) {
  return (
    <div
      className={cn(
        "rounded-none p-3",
        "border border-w-10 bg-well",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
};

Card.Row = function CardRow({ children, className, ...props }) {
  return (
    <div
      className={cn(
        "px-0 py-2.5 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
        "border-b border-w-5 last:border-b-0",
        "hover:bg-w-2",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
};
