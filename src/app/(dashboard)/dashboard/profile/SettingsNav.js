"use client";

import PropTypes from "prop-types";
import { SegmentedControl } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";

export const SETTINGS_SECTIONS = [
  { id: "general", label: "General", icon: "palette" },
  { id: "security", label: "Security and login", icon: "shield" },
  { id: "routing", label: "Routing", icon: "route" },
  { id: "network", label: "Network", icon: "wifi" },
  { id: "notifications", label: "Notifications", icon: "campaign" },
  { id: "data", label: "Data and backup", icon: "database" },
  { id: "system", label: "System", icon: "computer" },
  { id: "about", label: "About", icon: "info" },
];

export default function SettingsNav({ value, onChange }) {
  return (
    <>
      <SegmentedControl
        className="max-w-full self-start lg:hidden"
        options={SETTINGS_SECTIONS.map(({ id, label }) => ({ value: id, label }))}
        value={value}
        onChange={onChange}
      />
      <nav aria-label="Settings sections" className="hidden w-48 shrink-0 flex-col gap-px lg:flex">
        {SETTINGS_SECTIONS.map(({ id, label, icon }) => (
          <button
            key={id}
            type="button"
            aria-current={id === value ? "page" : undefined}
            onClick={() => onChange(id)}
            className={cn(
              "relative flex h-8 items-center gap-2.5 px-3 text-left text-[13px] transition-ui focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70",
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

SettingsNav.propTypes = { value: PropTypes.string.isRequired, onChange: PropTypes.func.isRequired };
