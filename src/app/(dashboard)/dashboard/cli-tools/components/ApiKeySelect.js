"use client";

import { useEffect, useMemo, useState } from "react";
import { readKeyPresets, upsertKeyPreset, deleteKeyPreset, subscribeKeyPresets } from "./cliEndpointPresets";
import Select from "@/shared/components/Select";

const CUSTOM_VALUE = "__custom__";
const SAVE_VALUE = "__save_key__";

export default function ApiKeySelect({ value, onChange, apiKeys = [], cloudEnabled = false, className = "" }) {
  const [savedKeys, setSavedKeys] = useState([]);
  const [customMode, setCustomMode] = useState(false);
  const [customInput, setCustomInput] = useState("");

  useEffect(() => {
    const sync = () => setSavedKeys(readKeyPresets());
    sync();
    return subscribeKeyPresets(sync);
  }, []);

  const options = useMemo(
    () => [
      ...apiKeys.map((k) => ({ value: k.key, label: k.key })),
      ...savedKeys.map((p) => ({ value: `saved:${p.name}`, label: p.key, url: p.key, saved: true })),
      { value: CUSTOM_VALUE, label: "Custom...", url: "" },
    ],
    [apiKeys, savedKeys]
  );

  const matched = value ? options.find((o) => o.value === value || o.url === value) : null;
  const mode = matched ? matched.value : (customMode || value ? CUSTOM_VALUE : (options[0]?.value ?? CUSTOM_VALUE));
  const inputValue = customMode ? customInput : (value || "");
  const isSaved = typeof mode === "string" && mode.startsWith("saved:");
  const isCustom = mode === CUSTOM_VALUE;
  const canSave = isCustom && (value || "").trim().length > 0 && !apiKeys.some((k) => k.key === value);
  const noKeys = apiKeys.length === 0 && savedKeys.length === 0 && !customMode && !value;

  const handleSelect = (e) => {
    const next = e.target.value;
    if (next === SAVE_VALUE) {
      upsertKeyPreset((value || "").trim());
      return;
    }
    if (next === CUSTOM_VALUE) {
      setCustomMode(true);
      setCustomInput("");
      onChange("");
      return;
    }
    setCustomMode(false);
    setCustomInput("");
    const opt = options.find((o) => o.value === next);
    if (opt) onChange(opt.url ?? opt.value);
  };

  const handleCustomInput = (e) => {
    const v = e.target.value;
    setCustomMode(true);
    setCustomInput(v);
    onChange(v);
  };

  const handleDeleteSaved = () => {
    if (!isSaved) return;
    deleteKeyPreset(mode.slice(6));
    setCustomMode(false);
    setCustomInput("");
    const fallback = options.find((o) => o.value !== CUSTOM_VALUE && o.value !== mode);
    onChange(fallback ? (fallback.url ?? fallback.value) : "");
  };

  if (noKeys) {
    return (
      <span className={`min-w-0  bg-w-5 px-2 py-2 text-xs text-w-70 sm:py-1.5 ${className}`}>
        {cloudEnabled ? "No API keys - Create one in Keys page" : "sk_9router (default)"}
      </span>
    );
  }

  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <div className="flex items-center gap-2">
        <Select
          aria-label="API key"
          value={mode}
          onChange={handleSelect}
          options={[
            ...options.map((o) => ({ value: o.value, label: o.label })),
            ...(canSave ? [{ value: SAVE_VALUE, label: "+ Save current as..." }] : []),
          ]}
          className="min-w-0 flex-1"
        />
        {isSaved && (
          <button type="button" onClick={handleDeleteSaved} className="p-1 text-w-70 hover:text-danger  transition-[background-color,border-color,color,opacity] duration-150 ease-terminal shrink-0" title="Delete saved key">
            <span className="material-symbols-outlined text-[14px]">delete</span>
          </button>
        )}
      </div>
      {isCustom && (
        <input
          type="text"
          value={inputValue}
          onChange={handleCustomInput}
          placeholder="sk-..."
          className="w-full min-w-0 px-2 py-2 bg-surface  border border-border text-xs focus:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 sm:py-1.5"
        />
      )}
    </div>
  );
}
