import { cn } from "@/shared/utils/cn";

export default function PageHeader({
  title,
  description,
  count,
  actions,
  icon,
  className,
  children,
}) {
  return (
    <div className={cn("flex flex-col gap-6 lg:gap-10", className)}>
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:gap-x-6">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="ui-display flex items-center gap-2.5 text-[24px] leading-8 tracking-[-0.025em] text-foreground">
            {icon && <span className="material-symbols-outlined text-[20px] text-icon">{icon}</span>}
            <span className="truncate">{title}</span>
            {count !== undefined && count !== null && (
              <span className="inline-flex h-5 shrink-0 items-center px-1.5 font-mono text-[11px] font-light text-w-70 shadow-[inset_0_0_0_1px_var(--color-w-10)]">
                {count}
              </span>
            )}
          </h1>
          {description && <p className="text-[13px] leading-5 text-w-70">{description}</p>}
        </div>
        {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 md:shrink-0 md:justify-end [&_button]:h-7">{actions}</div>}
      </div>
      {children}
    </div>
  );
}
