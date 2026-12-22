"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { UPDATER_CONFIG } from "@/shared/constants/config";
import { readPresets, upsertPreset, deletePreset, subscribePresets, stripSlash } from "./cliEndpointPresets";
import Select from "@/shared/components/Select";
import Modal from "@/shared/components/Modal";
import Button from "@/shared/components/Button";
import Input from "@/shared/components/Input";

const CUSTOM_VALUE = "__custom__";
const SAVE_VALUE = "__save__";

const ensureV1 = (url) => {
  const trimmed = (url || "").replace(/\/+$/, "");
  if (!trimmed) return "";
  return /\/v1$/.test(trimmed) ? trimmed : `${trimmed}/v1`;
};

const buildOptions = ({ requiresExternalUrl, tunnelEnabled, tunnelPublicUrl, tailscaleEnabled, tailscaleUrl, cloudEnabled, cloudUrl, savedPresets, withV1 }) => {
  const opts = [];
  const wrap = (url) => (withV1 ? ensureV1(url) : (url || "").replace(/\/+$/, ""));
  if (!requiresExternalUrl) {
    const localUrl = wrap(`http://127.0.0.1:${UPDATER_CONFIG.appPort}`);
    opts.push({ value: "local", label: localUrl, url: localUrl });
  }
  if (tunnelEnabled && tunnelPublicUrl) {
    const u = wrap(tunnelPublicUrl);
    opts.push({ value: "tunnel", label: u, url: u });
  }
  if (tailscaleEnabled && tailscaleUrl) {
    const u = wrap(tailscaleUrl);
    opts.push({ value: "tailscale", label: u, url: u });
  }
  if (cloudEnabled && cloudUrl) {
    const u = wrap(cloudUrl);
    opts.push({ value: "cloud", label: u, url: u });
  }
  savedPresets.forEach((p) => {
    opts.push({ value: `saved:${p.name}`, label: p.baseUrl, url: p.baseUrl, saved: true });
  });
  opts.push({ value: CUSTOM_VALUE, label: "Custom URL...", url: "" });
  return opts;
};

export default function BaseUrlSelect({
  value,
  onChange,
  requiresExternalUrl = false,
  tunnelEnabled = false,
  tunnelPublicUrl = "",
  tailscaleEnabled = false,
  tailscaleUrl = "",
  cloudEnabled = false,
  cloudUrl = "",
  withV1 = true,
  currentUrl = "",
}) {
  const [savedPresets, setSavedPresets] = useState([]);
  const [presetsLoaded, setPresetsLoaded] = useState(false);
  const [mode, setMode] = useState("");
  const [customInput, setCustomInput] = useState("");
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const initializedRef = useRef(false);
  const currentUrlRef = useRef("");
  const customInputRef = useRef("");

  useEffect(() => {
    const sync = () => {
      const presets = readPresets();
      setSavedPresets(presets);
      setMode((prev) => {
        if (prev !== CUSTOM_VALUE) return prev;
        const typed = stripSlash(customInputRef.current);
        if (!typed) return prev;
        const match = presets.find((p) => {
          const saved = stripSlash(p.baseUrl);
          return saved === typed || saved === ensureV1(typed);
        });
        return match ? `saved:${match.name}` : prev;
      });
    };
    sync();
    setPresetsLoaded(true);
    return subscribePresets(sync);
  }, []);

  const options = useMemo(
    () => buildOptions({ requiresExternalUrl, tunnelEnabled, tunnelPublicUrl, tailscaleEnabled, tailscaleUrl, cloudEnabled, cloudUrl, savedPresets, withV1 }),
    [requiresExternalUrl, tunnelEnabled, tunnelPublicUrl, tailscaleEnabled, tailscaleUrl, cloudEnabled, cloudUrl, savedPresets, withV1]
  );

  useEffect(() => {
    if (!presetsLoaded || options.length === 0) return;
    const normalizeUrl = (url) => (withV1 ? ensureV1(url) : stripSlash(url));
    const current = normalizeUrl(currentUrl);
    if (initializedRef.current && currentUrlRef.current === current) return;
    initializedRef.current = true;
    currentUrlRef.current = current;
    const matched = current
      ? options.find((o) => o.value !== CUSTOM_VALUE && normalizeUrl(o.url) === current)
      : null;
    if (matched) {
      setCustomInput("");
      customInputRef.current = "";
      setMode(matched.value);
      onChange(matched.url);
    } else if (current) {
      setCustomInput(current);
      customInputRef.current = current;
      setMode(CUSTOM_VALUE);
      onChange(current);
    } else {
      const target = options.find((o) => o.value !== CUSTOM_VALUE);
      if (!target) return;
      setMode(target.value);
      onChange(target.url);
    }
  }, [presetsLoaded, options, onChange, currentUrl, withV1]);

  const openSaveDialog = () => {
    const trimmed = (value || "").trim();
    if (!trimmed) return;
    let defaultName = trimmed;
    try { defaultName = new URL(trimmed).host; } catch {}
    setSaveName(defaultName);
    setSaveOpen(true);
  };

  const handleSaveConfirm = () => {
    const trimmed = (value || "").trim();
    const name = saveName.trim();
    if (!trimmed || !name) return;
    const saved = upsertPreset(trimmed, name);
    if (saved) setMode(`saved:${saved}`);
    setSaveOpen(false);
  };

  const handleSelect = (e) => {
    const next = e.target.value;
    if (next === SAVE_VALUE) {
      openSaveDialog();
      return;
    }
    setMode(next);
    if (next === CUSTOM_VALUE) {
      setCustomInput("");
      onChange("");
      return;
    }
    const opt = options.find((o) => o.value === next);
    if (opt) onChange(opt.url);
  };

  const handleCustomInput = (e) => {
    const v = e.target.value;
    customInputRef.current = v;
    setCustomInput(v);
    onChange(v);
  };

  const handleDeleteSaved = () => {
    if (!mode.startsWith("saved:")) return;
    deletePreset(mode.slice(6));
    setCustomInput("");
    const fallback = options.find((o) => o.value !== CUSTOM_VALUE && o.value !== mode);
    if (fallback) {
      setMode(fallback.value);
      onChange(fallback.url);
    } else {
      setMode(CUSTOM_VALUE);
      onChange("");
    }
  };

  const isSaved = mode.startsWith("saved:");
  const isCustom = mode === CUSTOM_VALUE;
  const canSave = isCustom && (customInput || "").trim().length > 0;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <Select
          aria-label="Base URL"
          value={mode}
          onChange={handleSelect}
          options={[
            ...options.map((o) => ({ value: o.value, label: o.label })),
            ...(canSave ? [{ value: SAVE_VALUE, label: "+ Save current as..." }] : []),
          ]}
          className="min-w-0 flex-1"
        />
        {isSaved && (
          <button type="button" onClick={handleDeleteSaved} className="p-1 text-w-70 hover:text-danger  transition-[background-color,border-color,color,opacity] duration-150 ease-terminal shrink-0" title="Delete saved endpoint">
            <span className="material-symbols-outlined text-[14px]">delete</span>
          </button>
        )}
      </div>
      {isCustom && (
        <input
          type="text"
          value={customInput}
          onChange={handleCustomInput}
          placeholder={withV1 ? "https://example.com/v1" : "https://example.com"}
          className="w-full min-w-0 px-2 py-2 bg-surface  border border-border text-xs focus:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 sm:py-1.5"
        />
      )}
      <Modal
        isOpen={saveOpen}
        onClose={() => setSaveOpen(false)}
        title="Save endpoint"
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={handleSaveConfirm} disabled={!saveName.trim()}>Save</Button>
          </>
        }
      >
        <Input
          label="Preset name"
          value={saveName}
          onChange={(e) => setSaveName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && saveName.trim()) handleSaveConfirm(); }}
          placeholder="e.g. Home server"
          autoFocus
        />
      </Modal>
    </div>
  );
}
