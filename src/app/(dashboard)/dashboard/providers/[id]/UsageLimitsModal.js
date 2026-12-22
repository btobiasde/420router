"use client";

import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Button, Input, Modal, Toggle } from "@/shared/components/ui";

const MIN_CAP = 1;
const MAX_CAP = 100;

function toInputValue(value) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function parseCap(value) {
  const trimmed = String(value).trim();
  if (!trimmed) return { valid: true, value: null };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < MIN_CAP || parsed > MAX_CAP) {
    return { valid: false, value: null };
  }
  return { valid: true, value: parsed };
}

function formatPercent(value) {
  return `${Math.round(value * 10) / 10}%`;
}

function currentUtilization(usage, window) {
  const fromState = usage?.usageCapState?.windows?.[window]?.utilization;
  if (typeof fromState === "number") return fromState;
  const quotaKeys = { weekly: "weekly (7d)", session: "session (5h)" };
  const quota = usage?.quotas?.[quotaKeys[window]];
  return typeof quota?.used === "number" ? quota.used : null;
}

function usageHint(usage, loading, window) {
  if (loading) return "Loading current usage...";
  const current = currentUtilization(usage, window);
  if (current === null) return "Current utilization unavailable";
  const capped = usage?.usageCapState?.windows?.[window]?.capped === true;
  return `Current utilization: ${formatPercent(current)}${capped ? " (capped)" : ""}`;
}

export default function UsageLimitsModal({ isOpen, onClose, onSave, connection }) {
  const initialCaps = connection?.providerSpecificData?.usageCaps || {};
  const [enabled, setEnabled] = useState(initialCaps.enabled === true);
  const [weekly, setWeekly] = useState(toInputValue(initialCaps.weekly));
  const [session, setSession] = useState(toInputValue(initialCaps.session));
  const [allowOverflow, setAllowOverflow] = useState(initialCaps.allowOverflow === true);
  const [usage, setUsage] = useState(null);
  const [usageLoading, setUsageLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setUsageLoading(true);
    fetch(`/api/usage/${connection.id}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setUsage(data);
      })
      .catch(() => {
        if (!cancelled) setUsage(null);
      })
      .finally(() => {
        if (!cancelled) setUsageLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [connection.id]);

  const weeklyResult = parseCap(weekly);
  const sessionResult = parseCap(session);
  const weeklyError = weeklyResult.valid ? "" : "Enter a number between 1 and 100";
  const sessionError = sessionResult.valid ? "" : "Enter a number between 1 and 100";
  const canSave = weeklyResult.valid && sessionResult.valid && !saving;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      const result = await onSave({
        enabled,
        weekly: weeklyResult.value,
        session: sessionResult.value,
        allowOverflow,
      });
      if (result?.ok) {
        onClose();
        return;
      }
      setError(result?.error || "Failed to save usage limits");
    } catch (saveError) {
      setError(saveError?.message || "Failed to save usage limits");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={saving ? () => {} : onClose}
      title="Usage limits"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={handleSave} disabled={!canSave} loading={saving}>Save</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-muted">
          Skip this Claude account once Anthropic reports its usage at or above a cap{connection?.name ? ` (${connection.name})` : ""}.
        </p>

        {error && (
          <div role="alert" className="border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger">
            {error}
          </div>
        )}

        <Toggle
          checked={enabled}
          onChange={setEnabled}
          label="Enable usage limits"
          description="Capped accounts are skipped until the window resets."
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="Weekly cap (%)"
            type="number"
            min={String(MIN_CAP)}
            max={String(MAX_CAP)}
            step="any"
            placeholder="No cap"
            value={weekly}
            onChange={(e) => setWeekly(e.target.value)}
            error={weeklyError}
            hint={usageHint(usage, usageLoading, "weekly")}
          />
          <Input
            label="Session (5h) cap (%)"
            type="number"
            min={String(MIN_CAP)}
            max={String(MAX_CAP)}
            step="any"
            placeholder="No cap"
            value={session}
            onChange={(e) => setSession(e.target.value)}
            error={sessionError}
            hint={usageHint(usage, usageLoading, "session")}
          />
        </div>

        <Toggle
          checked={allowOverflow}
          onChange={setAllowOverflow}
          label="Allow overflow when all accounts are capped"
          description="Keep using capped accounts when no uncapped account is available."
        />
      </div>
    </Modal>
  );
}

UsageLimitsModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  onSave: PropTypes.func.isRequired,
  connection: PropTypes.object,
};
