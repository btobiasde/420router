"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Modal from "./Modal";
import Button from "./Button";
import Input from "./Input";
import { cn } from "@/shared/utils/cn";

function StatusPill({ action }) {
  if (action === "add") {
    return (
      <span className="inline-flex items-center gap-1 rounded-none bg-highlight-soft px-2 py-0.5 text-xs font-medium text-highlight ">
        <span className="material-symbols-outlined text-[14px]">add_circle</span>
        New
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-none bg-w-5 px-2 py-0.5 text-xs font-medium text-w-70">
      <span className="material-symbols-outlined text-[14px]">skip_next</span>
      Skip
    </span>
  );
}

function PlanPill({ tier, source, note }) {
  // tier: "pro" | "trial" | "failed" | "unknown"
  const map = {
    pro: {
      label: "Pro",
      icon: "verified",
      cls: "bg-highlight-soft text-highlight ",
    },
    trial: {
      label: "Trial",
      icon: "warning",
      cls: "bg-warning-soft text-warning ",
    },
    failed: {
      label: "Failed",
      icon: "error",
      cls: "bg-danger-soft text-danger ",
    },
    unknown: {
      label: "Unknown",
      icon: "help",
      cls: "bg-w-5 text-w-70",
    },
  };
  const m = map[tier] || map.unknown;
  const title = [
    source === "stored" ? "from DB" : source === "probe" ? "probed live" : "heuristic",
    note,
  ].filter(Boolean).join(" • ");
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-none px-2 py-0.5 text-[10px] font-medium",
        m.cls,
      )}
      title={title}
    >
      <span className="material-symbols-outlined text-[12px]">{m.icon}</span>
      {m.label}
      {source === "probe" && <span className="opacity-60">●</span>}
    </span>
  );
}

export default function MergeConnectionsModal({ isOpen, onClose }) {
  const [step, setStep] = useState(1);
  const [direction, setDirection] = useState("push"); // "push" = this → other, "pull" = other → this
  const [targetDir, setTargetDir] = useState("");
  const [detecting, setDetecting] = useState(false);
  const [detected, setDetected] = useState([]);
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  // Set of fingerprints that user has UN-checked (will be excluded from execute)
  const [excluded, setExcluded] = useState(() => new Set());

  // Live probe results: fingerprint → { tier, source: "probe", note, status }
  // Overrides the heuristic from the preview when present.
  const [probeMap, setProbeMap] = useState(() => new Map());
  const [probing, setProbing] = useState(false);
  const [probeProgress, setProbeProgress] = useState({ done: 0, total: 0, ok: 0, persisted: 0 });

  const reset = useCallback(() => {
    setStep(1);
    setDirection("push");
    setTargetDir("");
    setDetected([]);
    setLoading(false);
    setExecuting(false);
    setPreview(null);
    setResult(null);
    setError(null);
    setExcluded(new Set());
    setProbeMap(new Map());
    setProbing(false);
    setProbeProgress({ done: 0, total: 0, ok: 0, persisted: 0 });
  }, []);

  // Whenever a new preview arrives, reset selection so that all "add" items are checked by default
  useEffect(() => {
    if (preview) {
      setExcluded(new Set());
      setProbeMap(new Map());
    }
  }, [preview]);

  // Derived stats based on current exclusion
  const addRows = useMemo(
    () => (preview?.details || []).filter((d) => d.action === "add" && d.fingerprint),
    [preview],
  );
  const selectedAddCount = useMemo(
    () => addRows.filter((d) => !excluded.has(d.fingerprint)).length,
    [addRows, excluded],
  );
  const allSelected = addRows.length > 0 && selectedAddCount === addRows.length;
  const noneSelected = selectedAddCount === 0;

  const toggleOne = useCallback((fp) => {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(fp)) next.delete(fp);
      else next.add(fp);
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    if (allSelected) {
      // Currently all selected → exclude all
      setExcluded(new Set(addRows.map((d) => d.fingerprint)));
    } else {
      // Some or none selected → select all
      setExcluded(new Set());
    }
  }, [addRows, allSelected]);

  // Number of qoder accounts in the to-add list - used to gate the probe button
  const qoderAddCount = useMemo(
    () => addRows.filter((d) => d.provider === "qoder").length,
    [addRows],
  );

  // Effective plan info per row: live probe overrides heuristic when present
  const effectivePlan = useCallback((row) => {
    const live = probeMap.get(row.fingerprint);
    if (live) {
      return { tier: live.tier, source: "probe", note: live.note || live.status || "" };
    }
    return {
      tier: row.planTier || "unknown",
      source: row.planSource || "heuristic",
      note: row.planNote || "",
    };
  }, [probeMap]);

  const handleProbePlans = useCallback(async () => {
    if (probing || !preview || qoderAddCount === 0) return;
    setProbing(true);
    setError(null);
    setProbeProgress({ done: 0, total: qoderAddCount, ok: 0, persisted: 0 });

    // Only probe currently-checked qoder rows (user might have unchecked some)
    const fps = addRows
      .filter((d) => d.provider === "qoder" && !excluded.has(d.fingerprint))
      .map((d) => d.fingerprint);

    if (fps.length === 0) {
      setProbing(false);
      return;
    }

    try {
      const res = await fetch("/api/sync/merge-to-target/probe-plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          direction,
          externalDataDir: targetDir.trim(),
          fingerprints: fps,
          persist: true,
        }),
      });
      if (!res.ok || !res.body) {
        const txt = await res.text().catch(() => "");
        throw new Error(`Probe failed (${res.status}) ${txt}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let done = 0;
      let ok = 0;
      let total = fps.length;
      let persisted = 0;

      while (true) {
        const { value, done: readerDone } = await reader.read();
        if (readerDone) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          let evt;
          try { evt = JSON.parse(line); } catch { continue; }
          if (evt.type === "start") {
            total = evt.total || total;
          } else if (evt.type === "result") {
            done++;
            if (evt.ok) ok++;
            setProbeMap((prev) => {
              const next = new Map(prev);
              next.set(evt.fingerprint, {
                tier: evt.tier || "unknown",
                planTierRaw: evt.planTierRaw || "",
                status: evt.status || "",
                ok: !!evt.ok,
                error: evt.error || null,
                note: evt.ok ? (evt.planTierRaw || "probed") : (evt.error || "failed"),
              });
              return next;
            });
            setProbeProgress({ done, total, ok, persisted });
          } else if (evt.type === "done") {
            persisted = evt.persisted || 0;
            setProbeProgress({ done: evt.total || done, total: evt.total || total, ok: evt.ok || ok, persisted });
          } else if (evt.type === "warn") {
            // Non-fatal warning (e.g. persist failed)
            console.warn("[merge-probe]", evt.message);
          }
        }
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setProbing(false);
    }
  }, [probing, preview, qoderAddCount, addRows, excluded, direction, targetDir]);

  const exclTrialAuto = useCallback(() => {
    // Convenience: auto-uncheck all rows with effective plan = trial or failed
    const next = new Set(excluded);
    for (const row of addRows) {
      const p = effectivePlan(row);
      if (p.tier === "trial" || p.tier === "failed") {
        next.add(row.fingerprint);
      }
    }
    setExcluded(next);
  }, [addRows, effectivePlan, excluded]);

  const handleClose = useCallback(() => {
    reset();
    onClose();
  }, [reset, onClose]);

  const handleDetect = useCallback(async () => {
    setDetecting(true);
    setError(null);
    try {
      const res = await fetch("/api/sync/merge-to-target/detect");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Detection failed");
      setDetected(data.detected || []);
      if (data.detected?.length === 1) {
        setTargetDir(data.detected[0].dataDir);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setDetecting(false);
    }
  }, []);

  const handlePreview = useCallback(async () => {
    if (!targetDir.trim()) {
      setError("Please enter the other instance's data directory path");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/sync/merge-to-target", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          direction,
          externalDataDir: targetDir.trim(),
          dryRun: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Preview failed");
      setPreview(data);
      setStep(2);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [direction, targetDir]);

  const handleExecute = useCallback(async () => {
    setExecuting(true);
    setError(null);
    try {
      const res = await fetch("/api/sync/merge-to-target", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          direction,
          externalDataDir: targetDir.trim(),
          dryRun: false,
          excludeFingerprints: Array.from(excluded),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Merge failed");
      setResult(data);
      setStep(3);
    } catch (err) {
      setError(err.message);
    } finally {
      setExecuting(false);
    }
  }, [direction, targetDir, excluded]);

  const isPull = direction === "pull";
  const otherLabel = isPull ? "Source" : "Target";
  const titleVerb = isPull ? "Import from" : "Export to";

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Merge Connections" size="lg">
      <div className="flex flex-col gap-4">
        {error && (
          <div className="flex items-start gap-2 rounded-none border border-danger/30 bg-danger-soft px-3 py-2">
            <span className="material-symbols-outlined text-[18px] text-danger mt-0.5 shrink-0">error</span>
            <p className="text-sm text-danger ">{error}</p>
          </div>
        )}

        {step === 1 && (
          <>
            {/* Direction toggle */}
            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium text-foreground">Direction</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDirection("push")}
                  className={cn(
                    "flex flex-col items-start gap-1 rounded-none border px-3 py-2.5 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
                    direction === "push"
                      ? "border-primary bg-primary/5 text-foreground"
                      : "border-border bg-bg hover:border-w-16/40"
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px]">upload</span>
                    <span className="text-sm font-medium">Push</span>
                  </div>
                  <p className="text-[11px] text-w-70">This instance → other instance</p>
                </button>
                <button
                  type="button"
                  onClick={() => setDirection("pull")}
                  className={cn(
                    "flex flex-col items-start gap-1 rounded-none border px-3 py-2.5 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
                    direction === "pull"
                      ? "border-primary bg-primary/5 text-foreground"
                      : "border-border bg-bg hover:border-w-16/40"
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px]">download</span>
                    <span className="text-sm font-medium">Pull</span>
                  </div>
                  <p className="text-[11px] text-w-70">Other instance → this instance</p>
                </button>
              </div>
            </div>

            <p className="text-sm text-w-70">
              {isPull
                ? "Import provider connections from another 420router instance into this one. Duplicate accounts (same provider + email) are skipped automatically."
                : "Transfer provider connections to another 420router instance on this machine. Duplicate accounts (same provider + email) are skipped automatically."}
            </p>

            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium text-foreground">
                {isPull ? "Source DATA_DIR (other instance)" : "Target DATA_DIR (other instance)"}
              </label>
              <div className="flex gap-2">
                <Input
                  placeholder="e.g. C:\Users\you\AppData\Roaming\9router"
                  value={targetDir}
                  onChange={(e) => setTargetDir(e.target.value)}
                  className="flex-1"
                />
                <Button variant="outline" size="sm" icon="radar" onClick={handleDetect} loading={detecting}>
                  Detect
                </Button>
              </div>
            </div>

            {detected.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs font-medium text-w-70">Detected instances:</p>
                {detected.map((inst) => (
                  <button
                    key={inst.dataDir}
                    type="button"
                    onClick={() => setTargetDir(inst.dataDir)}
                    className={cn(
                      "flex items-center gap-2 w-full rounded-none border px-3 py-2.5 text-left text-sm transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
                      targetDir === inst.dataDir
                        ? "border-primary bg-primary/5 text-foreground"
                        : "border-border bg-bg hover:border-w-16/40"
                    )}
                  >
                    <span className="material-symbols-outlined text-[18px] text-w-70 shrink-0">folder</span>
                    <div className="min-w-0 flex-1">
                      <p className="font-mono text-xs truncate">{inst.dataDir}</p>
                      <p className="text-[11px] text-w-70">{inst.label}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <Button variant="ghost" onClick={handleClose}>Cancel</Button>
              <Button variant="primary" icon="search" onClick={handlePreview} loading={loading} disabled={!targetDir.trim()}>
                Preview {isPull ? "Import" : "Export"}
              </Button>
            </div>
          </>
        )}

        {step === 2 && preview && (
          <>
            <div className="flex items-center gap-2 rounded-none bg-bg border border-border px-3 py-2">
              <span className="material-symbols-outlined text-[18px] text-primary">
                {isPull ? "download" : "upload"}
              </span>
              <p className="text-xs text-w-70">
                <span className="font-medium text-foreground">{titleVerb}</span>{" "}
                <span className="font-mono">{preview.sourceDataDir || "?"}</span>
                {" → "}
                <span className="font-mono">{preview.targetDataDir || "?"}</span>
              </p>
            </div>

            <div className="grid grid-cols-5 gap-2">
              <div className="rounded-none bg-bg border border-border p-2.5 text-center">
                <p className="text-base font-bold text-foreground">{preview.summary.totalSource}</p>
                <p className="text-[10px] text-w-70">Source</p>
              </div>
              <div className="rounded-none bg-bg border border-border p-2.5 text-center">
                <p className="text-base font-bold text-foreground">{preview.summary.totalTarget}</p>
                <p className="text-[10px] text-w-70">{otherLabel === "Source" ? "Target (this)" : "Target"}</p>
              </div>
              <div className="rounded-none bg-highlight-soft border border-highlight-border p-2.5 text-center">
                <p className="text-base font-bold text-highlight ">+{preview.summary.toAdd}</p>
                <p className="text-[10px] text-highlight ">To Add</p>
              </div>
              <div className="rounded-none bg-bg border border-border p-2.5 text-center">
                <p className="text-base font-bold text-w-70">{preview.summary.toSkip}</p>
                <p className="text-[10px] text-w-70">Duplicates</p>
              </div>
              <div className="rounded-none bg-primary/10 border border-primary/20 p-2.5 text-center">
                <p className="text-base font-bold text-primary">{preview.summary.afterMerge}</p>
                <p className="text-[10px] text-primary">After Merge</p>
              </div>
            </div>

            {preview.providerBreakdown?.length > 0 && (
              <div className="overflow-auto rounded-none border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-bg">
                    <tr className="border-b border-border text-left">
                      <th className="px-3 py-2 text-xs font-medium text-w-70">Provider</th>
                      <th className="px-3 py-2 text-xs font-medium text-w-70 text-center">Source</th>
                      <th className="px-3 py-2 text-xs font-medium text-w-70 text-center">Target</th>
                      <th className="px-3 py-2 text-xs font-medium text-highlight text-center">+ Add</th>
                      <th className="px-3 py-2 text-xs font-medium text-w-70 text-center">Skip</th>
                      <th className="px-3 py-2 text-xs font-medium text-primary text-center">After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.providerBreakdown.map((row) => (
                      <tr key={row.provider} className="border-b border-border/50 last:border-0">
                        <td className="px-3 py-1.5 text-xs font-mono font-medium">{row.provider}</td>
                        <td className="px-3 py-1.5 text-xs text-center">{row.source || <span className="text-w-70">-</span>}</td>
                        <td className="px-3 py-1.5 text-xs text-center">{row.target || <span className="text-w-70">-</span>}</td>
                        <td className="px-3 py-1.5 text-xs text-center text-highlight font-medium">
                          {row.toAdd > 0 ? `+${row.toAdd}` : <span className="text-w-70">-</span>}
                        </td>
                        <td className="px-3 py-1.5 text-xs text-center text-w-70">
                          {row.toSkip > 0 ? row.toSkip : "-"}
                        </td>
                        <td className="px-3 py-1.5 text-xs text-center font-bold text-primary">{row.afterMerge}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-bg font-semibold">
                    <tr className="border-t border-border">
                      <td className="px-3 py-2 text-xs text-w-70">Total</td>
                      <td className="px-3 py-2 text-xs text-center">{preview.summary.totalSource}</td>
                      <td className="px-3 py-2 text-xs text-center">{preview.summary.totalTarget}</td>
                      <td className="px-3 py-2 text-xs text-center text-highlight ">+{preview.summary.toAdd}</td>
                      <td className="px-3 py-2 text-xs text-center text-w-70">{preview.summary.toSkip}</td>
                      <td className="px-3 py-2 text-xs text-center text-primary">{preview.summary.afterMerge}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {preview.summary.toAdd === 0 ? (
              <div className="flex items-center gap-2 rounded-none bg-bg border border-border px-3 py-4">
                <span className="material-symbols-outlined text-w-70">check_circle</span>
                <p className="text-sm text-w-70">All accounts already exist in the target. Nothing to merge.</p>
              </div>
            ) : (
              <details className="group" open={addRows.length > 0}>
                <summary className="flex items-center justify-between gap-2 cursor-pointer text-xs text-w-70 hover:text-foreground transition-[background-color,border-color,color,opacity] duration-150 ease-terminal">
                  <span className="flex items-center gap-1">
                    <span className="material-symbols-outlined text-[16px] transition-transform group-open:rotate-90">chevron_right</span>
                    Show {preview.details?.length || 0} account details
                  </span>
                  {addRows.length > 0 && (
                    <span className={cn(
                      "rounded-none px-2 py-0.5 text-[10px] font-medium",
                      noneSelected
                        ? "bg-danger-soft text-danger "
                        : "bg-primary/10 text-primary",
                    )}>
                      {selectedAddCount}/{addRows.length} selected
                    </span>
                  )}
                </summary>

                {/* Plan-probe toolbar (qoder only) */}
                {qoderAddCount > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-none border border-border bg-bg/50 p-2">
                    <span className="material-symbols-outlined text-[16px] text-w-70">verified_user</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[11px] text-w-70">
                        {probing ? (
                          <>Probing qoder plans… <span className="font-mono">{probeProgress.done}/{probeProgress.total}</span> ({probeProgress.ok} ok)</>
                        ) : probeMap.size > 0 ? (
                          <>Probed <span className="font-mono">{probeProgress.ok}</span>/{probeProgress.total} qoder accounts{probeProgress.persisted > 0 ? `, persisted ${probeProgress.persisted}` : ""}.</>
                        ) : (
                          <>Plan tiers below are <span className="font-medium text-foreground">heuristic</span>. Probe live for accurate values.</>
                        )}
                      </p>
                      {probing && (
                        <div className="mt-1 h-1 w-full overflow-hidden rounded-none bg-border">
                          <div
                            className="h-full bg-primary transition-[background-color,border-color,color,opacity]"
                            style={{ width: `${probeProgress.total ? Math.round((probeProgress.done / probeProgress.total) * 100) : 0}%` }}
                          />
                        </div>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      icon={probing ? "hourglass_empty" : "wifi_tethering"}
                      onClick={handleProbePlans}
                      loading={probing}
                      disabled={probing || qoderAddCount === 0}
                    >
                      {probeMap.size > 0 ? "Re-probe" : "Probe live"}
                    </Button>
                    {(probeMap.size > 0 || preview.details.some((d) => d.action === "add" && (d.planTier === "trial" || d.planTier === "failed"))) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon="filter_alt_off"
                        onClick={exclTrialAuto}
                        disabled={probing}
                        title="Uncheck rows tagged as Trial or Failed"
                      >
                        Skip non-Pro
                      </Button>
                    )}
                  </div>
                )}

                <div className="mt-2 max-h-72 overflow-auto rounded-none border border-border">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-bg z-10">
                      <tr className="border-b border-border text-left">
                        <th className="px-2 py-2 text-xs font-medium text-w-70 w-9">
                          {addRows.length > 0 ? (
                            <input
                              type="checkbox"
                              checked={allSelected}
                              ref={(el) => { if (el) el.indeterminate = !allSelected && !noneSelected; }}
                              onChange={toggleAll}
                              className="size-3.5 cursor-pointer accent-primary"
                              title={allSelected ? "Deselect all" : "Select all"}
                            />
                          ) : null}
                        </th>
                        <th className="px-3 py-2 text-xs font-medium text-w-70">Status</th>
                        <th className="px-3 py-2 text-xs font-medium text-w-70">Provider</th>
                        <th className="px-3 py-2 text-xs font-medium text-w-70">Account</th>
                        <th className="px-3 py-2 text-xs font-medium text-w-70">Plan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.details.map((d, i) => {
                        const isAdd = d.action === "add" && d.fingerprint;
                        const isExcluded = isAdd && excluded.has(d.fingerprint);
                        const plan = isAdd ? effectivePlan(d) : null;
                        return (
                          <tr
                            key={i}
                            className={cn(
                              "border-b border-border/50 last:border-0 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal",
                              isAdd && "cursor-pointer hover:bg-bg",
                              isAdd && isExcluded && "opacity-50",
                            )}
                            onClick={isAdd ? () => toggleOne(d.fingerprint) : undefined}
                          >
                            <td className="px-2 py-1.5 align-middle">
                              {isAdd ? (
                                <input
                                  type="checkbox"
                                  checked={!isExcluded}
                                  onChange={(e) => { e.stopPropagation(); toggleOne(d.fingerprint); }}
                                  onClick={(e) => e.stopPropagation()}
                                  className="size-3.5 cursor-pointer accent-primary"
                                />
                              ) : (
                                <span className="text-w-70 text-[10px]">-</span>
                              )}
                            </td>
                            <td className="px-3 py-1.5"><StatusPill action={d.action} /></td>
                            <td className="px-3 py-1.5 text-xs font-mono">{d.provider}</td>
                            <td className={cn(
                              "px-3 py-1.5 text-xs truncate max-w-[180px]",
                              isAdd && isExcluded && "line-through",
                            )}>
                              {d.email || d.name || "-"}
                            </td>
                            <td className="px-3 py-1.5">
                              {plan ? (
                                <PlanPill tier={plan.tier} source={plan.source} note={plan.note} />
                              ) : (
                                <span className="text-w-70 text-[10px]">-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {addRows.length > 0 && (
                  <p className="mt-1.5 text-[11px] text-w-70">
                    Uncheck rows to skip them. Plan tier with <span className="font-mono">●</span> is from a live probe; otherwise heuristic.
                  </p>
                )}
              </details>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <Button variant="ghost" onClick={() => setStep(1)}>Back</Button>
              <Button
                variant="primary"
                icon={isPull ? "download" : "merge_type"}
                onClick={handleExecute}
                loading={executing}
                disabled={!preview.summary.toAdd || noneSelected}
              >
                {isPull ? "Import" : "Merge"} {selectedAddCount} Connection{selectedAddCount !== 1 ? "s" : ""}
              </Button>
            </div>
          </>
        )}

        {step === 3 && result && (
          <>
            <div className={cn(
              "flex items-start gap-3 rounded-none border px-4 py-3",
              result.errors?.length ? "border-danger/30 bg-danger-soft" : "border-highlight-border bg-highlight-soft"
            )}>
              <span className={cn(
                "material-symbols-outlined text-[22px] mt-0.5 shrink-0",
                result.errors?.length ? "text-danger" : "text-highlight"
              )}>
                {result.errors?.length ? "warning" : "check_circle"}
              </span>
              <div>
                <p className={cn(
                  "font-medium text-sm",
                  result.errors?.length ? "text-danger " : "text-highlight "
                )}>
                  {result.errors?.length
                    ? `${isPull ? "Import" : "Merge"} completed with errors`
                    : `Successfully ${isPull ? "imported" : "merged"} ${result.summary.toAdd} connection${result.summary.toAdd !== 1 ? "s" : ""}!`}
                </p>
                {result.errors?.map((e, i) => (
                  <p key={i} className="text-xs text-danger mt-1">{e}</p>
                ))}
              </div>
            </div>

            {result.backupPath && (
              <div className="flex items-start gap-2 rounded-none bg-bg border border-border px-3 py-2">
                <span className="material-symbols-outlined text-[16px] text-w-70 mt-0.5 shrink-0">backup</span>
                <p className="text-xs text-w-70">
                  Backup saved: <span className="font-mono break-all">{result.backupPath}</span>
                </p>
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-border">
              <Button variant="primary" onClick={handleClose}>Done</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
