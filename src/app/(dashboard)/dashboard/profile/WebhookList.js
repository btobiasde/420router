"use client";

import { useState } from "react";
import { Button, Input } from "@/shared/components/ui";
import { MAX_WEBHOOKS, isMaskedWebhook, isValidWebhookUrl } from "@/shared/services/resetAlertModel";

const newId = () => `wh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function webhookListError(webhooks) {
  const seen = new Set();
  for (const hook of webhooks) {
    const url = hook.url.trim();
    if (isMaskedWebhook(url)) continue;
    if (!isValidWebhookUrl(url)) return "Enter a valid Discord webhook URL for every entry.";
    if (seen.has(url)) return "The same webhook URL is listed twice.";
    seen.add(url);
  }
  return "";
}

function urlError(webhooks, hook) {
  const url = hook.url.trim();
  if (!url || isMaskedWebhook(url)) return "";
  if (!isValidWebhookUrl(url)) return "Use a https://discord.com/api/webhooks/ URL.";
  return webhooks.some((other) => other.id !== hook.id && other.url.trim() === url) ? "This URL is already in the list." : "";
}

export default function WebhookList({ webhooks, onChange, testEndpoint, message, roleIds, disabled, emptyText }) {
  const [testing, setTesting] = useState("");
  const [results, setResults] = useState({});
  const [summary, setSummary] = useState(null);

  const update = (id, patch) => {
    onChange(webhooks.map((hook) => (hook.id === id ? { ...hook, ...patch } : hook)));
    setResults((prev) => ({ ...prev, [id]: null }));
  };

  const test = async (hook) => {
    setTesting(hook ? hook.id : "all");
    setSummary(null);
    setResults({});
    const target = !hook ? { webhooks }
      : isMaskedWebhook(hook.url) ? { webhookId: hook.id }
        : { webhookId: hook.id, url: hook.url.trim(), name: hook.name };
    try {
      const res = await fetch(testEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...target, roleIds, content: message }),
      });
      const data = await res.json();
      const list = data?.data?.results;
      if (!list) {
        setSummary({ ok: false, text: data?.message || "Discord test failed" });
        return;
      }
      setResults(Object.fromEntries(list.map((result) => [result.id, result])));
      const failed = list.filter((result) => !result.ok).length;
      setSummary({ ok: !failed, text: failed ? `${failed} of ${list.length} webhooks failed` : `Test message sent to ${list.length === 1 ? list[0].name : `${list.length} webhooks`}` });
    } catch {
      setSummary({ ok: false, text: "An error occurred" });
    } finally {
      setTesting("");
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Webhooks</span>
      {webhooks.length === 0 && <p className="text-[12px] text-muted">{emptyText}</p>}
      {webhooks.length > 0 && (
        <ul className="flex flex-col divide-y divide-w-5 border border-w-10">
          {webhooks.map((hook, index) => {
            const saved = isMaskedWebhook(hook.url);
            const label = hook.name.trim() || `Webhook ${index + 1}`;
            const result = results[hook.id];
            return (
              <li key={hook.id} className="flex flex-col gap-2 px-3 py-2.5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                  {saved ? (
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-foreground">{label}</p>
                      <p className="truncate font-mono text-[11px] text-muted">{hook.url}</p>
                    </div>
                  ) : (
                    <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[1fr_2fr]">
                      <Input
                        aria-label={`Name of webhook ${index + 1}`}
                        value={hook.name}
                        maxLength={60}
                        onChange={(e) => update(hook.id, { name: e.target.value })}
                        placeholder="Name"
                        disabled={disabled}
                      />
                      <Input
                        aria-label={`URL of webhook ${index + 1}`}
                        type="url"
                        value={hook.url}
                        onChange={(e) => update(hook.id, { url: e.target.value })}
                        placeholder="https://discord.com/api/webhooks/…"
                        error={urlError(webhooks, hook)}
                        disabled={disabled}
                      />
                    </div>
                  )}
                  <div className="flex shrink-0 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      loading={testing === hook.id}
                      disabled={disabled || Boolean(testing) || (!saved && !isValidWebhookUrl(hook.url))}
                      onClick={() => test(hook)}
                      aria-label={`Test ${label}`}
                    >
                      Test
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      onClick={() => onChange(webhooks.filter((other) => other.id !== hook.id))}
                      aria-label={`Remove ${label}`}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
                {result && (
                  <p className={`text-[12px] ${result.ok ? "text-highlight" : "text-danger"}`}>{result.message}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          icon="add"
          disabled={disabled || webhooks.length >= MAX_WEBHOOKS}
          onClick={() => onChange([...webhooks, { id: newId(), name: "", url: "" }])}
        >
          Add webhook
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          loading={testing === "all"}
          disabled={disabled || Boolean(testing) || Boolean(webhookListError(webhooks))}
          onClick={() => test(null)}
        >
          Test all
        </Button>
      </div>
      <p aria-live="polite" className={`text-[12px] ${summary?.ok ? "text-highlight" : "text-danger"}`}>{summary?.text}</p>
    </div>
  );
}
