"use client";

import PropTypes from "prop-types";
import { PageHeader, Select } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";

export const SETTINGS_SECTIONS = [
  { id: "general", label: "General", icon: "palette" },
  { id: "security", label: "Security and login", icon: "shield" },
  { id: "routing", label: "Routing", icon: "route" },
  { id: "network", label: "Network", icon: "wifi" },
  { id: "notifications", label: "Notifications", icon: "campaign" },
  { id: "data", label: "Data and backup", icon: "database" },
  { id: "about", label: "System and about", icon: "info" },
];

function SettingsNav({ value, onChange, onPreload }) {
  return (
    <>
      <Select
        className="w-56 max-w-full self-start lg:hidden"
        aria-label="Settings section"
        options={SETTINGS_SECTIONS.map(({ id, label }) => ({ value: id, label }))}
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
      />
      <nav aria-label="Settings sections" className="hidden w-48 shrink-0 flex-col gap-px lg:flex">
        {SETTINGS_SECTIONS.map(({ id, label, icon }) => (
          <button
            key={id}
            type="button"
            aria-current={id === value ? "page" : undefined}
            onClick={() => onChange?.(id)}
            onPointerEnter={() => onPreload?.(id)}
            onFocus={() => onPreload?.(id)}
            className={cn(
              "relative flex h-8 items-center gap-2.5 px-3 text-left text-[13px] transition-[background-color,color] duration-150 ease-terminal focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70",
              id === value
                ? "bg-w-10 text-foreground before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-foreground"
                : "text-w-90 hover:bg-w-5 hover:text-foreground"
            )}
          >
            <span className="material-symbols-outlined text-[16px] text-icon" aria-hidden="true">{icon}</span>
            {label}
          </button>
        ))}
      </nav>
    </>
  );
}

SettingsNav.propTypes = {
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func,
  onPreload: PropTypes.func,
};

export function SettingsFrame({ value = "", onChange, onPreload, children }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader title="Settings" description="Manage your preferences, security and integrations" />
      <div className="flex min-w-0 flex-col gap-6 lg:flex-row lg:gap-10">
        <SettingsNav value={value} onChange={onChange} onPreload={onPreload} />
        {children}
      </div>
    </div>
  );
}

SettingsFrame.propTypes = { value: PropTypes.string, onChange: PropTypes.func, onPreload: PropTypes.func, children: PropTypes.node };
