"use client";

import { useState, useEffect } from "react";
import { getDefaultPricing } from "open-sse/providers/pricing.js";
import Modal, { ConfirmModal } from "./Modal";
import Button from "./Button";
import Badge from "./Badge";
import { useNotificationStore } from "@/store/notificationStore";

export default function PricingModal({ isOpen, onClose, onSave }) {
  const [pricingData, setPricingData] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const notify = useNotificationStore();

  useEffect(() => {
    if (isOpen) {
      loadPricing();
    }
  }, [isOpen]);

  const loadPricing = async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/pricing");
      if (response.ok) {
        const data = await response.json();
        setPricingData(data);
      } else {
        const defaults = getDefaultPricing();
        setPricingData(defaults);
      }
    } catch (error) {
      console.error("Failed to load pricing:", error);
      const defaults = getDefaultPricing();
      setPricingData(defaults);
    } finally {
      setLoading(false);
    }
  };

  const handlePricingChange = (provider, model, field, value) => {
    const numValue = parseFloat(value);
    if (isNaN(numValue) || numValue < 0) return;

    setPricingData(prev => {
      const newData = { ...prev };
      if (!newData[provider]) newData[provider] = {};
      if (!newData[provider][model]) newData[provider][model] = {};
      newData[provider][model][field] = numValue;
      return newData;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const response = await fetch("/api/pricing", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pricingData)
      });

      if (response.ok) {
        notify.success("Pricing saved");
        onSave?.();
        onClose();
      } else {
        const data = await response.json().catch(() => ({}));
        notify.error(data.error || "Failed to save pricing");
      }
    } catch (error) {
      console.error("Failed to save pricing:", error);
      notify.error("Failed to save pricing");
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      const response = await fetch("/api/pricing", { method: "DELETE" });
      if (response.ok) {
        const defaults = getDefaultPricing();
        setPricingData(defaults);
        notify.success("Pricing reset to defaults");
      } else {
        const data = await response.json().catch(() => ({}));
        notify.error(data.error || "Failed to reset pricing");
      }
    } catch (error) {
      console.error("Failed to reset pricing:", error);
      notify.error("Failed to reset pricing");
    } finally {
      setResetting(false);
      setResetOpen(false);
    }
  };

  const allProviders = Object.keys(pricingData).sort();
  const pricingFields = ["input", "output", "cached", "reasoning", "cache_creation"];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Pricing Configuration"
      size="6xl"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button variant="danger" size="sm" onClick={() => setResetOpen(true)} disabled={saving || resetting}>
            Reset to Defaults
          </Button>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : "Save Changes"}
            </Button>
          </div>
        </div>
      }
    >
      {loading ? (
        <div className="py-8 text-center text-muted">Loading pricing data...</div>
      ) : (
        <div className="space-y-6">
          <div className="border border-w-10 bg-surface-2 p-3 text-[13px]">
            <p className="mb-1 font-medium text-foreground">Pricing Rates Format</p>
            <p className="text-muted">
              All rates are in <strong>dollars per million tokens</strong> ($/1M tokens).
              Example: Input rate of 2.50 means $2.50 per 1,000,000 input tokens.
              For models marked Peak these are the off-peak rates; their peak hours are kept as they are.
            </p>
          </div>

          {allProviders.map(provider => {
            const models = Object.keys(pricingData[provider]).sort();
            return (
              <div key={provider} className="border border-w-10 overflow-hidden">
                <div className="bg-surface-2 px-4 py-2 font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">
                  {provider.toUpperCase()}
                </div>
                <div className="overflow-x-auto">
                  <table className="ui-table">
                    <thead>
                      <tr>
                        <th>Model</th>
                        <th className="text-right">Input</th>
                        <th className="text-right">Output</th>
                        <th className="text-right">Cached</th>
                        <th className="text-right">Reasoning</th>
                        <th className="text-right">Cache Creation</th>
                      </tr>
                    </thead>
                    <tbody>
                      {models.map(model => (
                        <tr key={model}>
                          <td className="font-mono text-[12px] text-w-70">
                            {model}
                            {pricingData[provider][model].peak && <Badge variant="neutral" size="sm" className="ml-2">Peak</Badge>}
                          </td>
                          {pricingFields.map(field => (
                            <td key={field}>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                aria-label={`${provider} ${model} ${field.replace("_", " ")} rate`}
                                value={pricingData[provider][model][field] || 0}
                                onChange={(e) => handlePricingChange(provider, model, field, e.target.value)}
                                className="w-20 rounded-none border border-w-10 bg-well px-2 py-1 text-right text-[13px] text-foreground focus:outline-none hover:border-w-16 focus:border-w-40"
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}

          {allProviders.length === 0 && (
            <div className="ui-empty py-8 text-center text-muted">
              No pricing data available
            </div>
          )}
        </div>
      )}
      <ConfirmModal
        isOpen={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirm={handleReset}
        title="Reset pricing"
        message="Reset all pricing to defaults? This cannot be undone."
        confirmText="Reset"
        cancelText="Cancel"
        variant="danger"
        loading={resetting}
      />
    </Modal>
  );
}
