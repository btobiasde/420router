"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import { Card, Input, Button, Badge, ConfirmModal, Skeleton } from "@/shared/components/ui";
import { validateRule } from "@/lib/insights/rules";
import { fmtInt, fmtUsd, fmtRelative } from "../format";

const AUDIT_LIMIT = 12;
const SOURCE_BADGE = {
  rule: { label: "rule", variant: "primary" },
  "built-in": { label: "built-in", variant: "warning" },
  combo: { label: "combo", variant: "default" },
};

export default function RoutingPanel({ rewrites, ruleStats, onChanged }) {
  const [rules, setRules] = useState([]);
  const [loadingRules, setLoadingRules] = useState(true);
  const [form, setForm] = useState({ from: "", to: "" });
  const [fieldError, setFieldError] = useState({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const loadRules = useCallback(async () => {
    setLoadingRules(true);
    try {
      const res = await fetch("/api/insights/rules");
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) setRules(json.data);
      else setNotice({ tone: "error", text: json?.message || "Failed to load rules" });
    } catch {
      setNotice({ tone: "error", text: "Failed to load rules" });
    } finally {
      setLoadingRules(false);
    }
  }, []);

  useEffect(() => { loadRules(); }, [loadRules]);

  const statsByRule = useMemo(() => Object.fromEntries((ruleStats || []).map((r) => [r.rule, r])), [ruleStats]);

  const onField = (key) => (e) => {
    const next = { ...form, [key]: e.target.value };
    setForm(next);
    if (fieldError[key]) {
      const check = validateRule(next, rules);
      setFieldError(check.ok ? {} : check.field === key ? { [key]: check.message } : {});
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setNotice(null);
    const check = validateRule(form, rules);
    if (!check.ok) {
      setFieldError({ [check.field || "from"]: check.message });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/insights/rules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(check.rule),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setFieldError({ to: json?.message || "Failed to save rule" });
        return;
      }
      setForm({ from: "", to: "" });
      setFieldError({});
      setNotice({ tone: "success", text: `Rule saved: ${check.rule.from} -> ${check.rule.to}` });
      await loadRules();
      onChanged?.();
    } catch {
      setFieldError({ to: "Network error - rule not saved" });
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/insights/rules?from=${encodeURIComponent(pendingDelete.from)}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to delete rule");
      setNotice({ tone: "success", text: `Rule removed: ${pendingDelete.from}` });
      await loadRules();
      onChanged?.();
    } catch (err) {
      setNotice({ tone: "error", text: err.message });
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  };

  const audit = showAll ? rewrites : rewrites.slice(0, AUDIT_LIMIT);
  const rewrittenCount = rewrites.filter((r) => r.source === "rule" || r.source === "built-in").reduce((n, r) => n + r.requests, 0);

  return (
    <Card title="Model Routing">
      <div className="flex flex-col gap-4">
      <span className="text-[13px] text-muted">
        Rules rewrite a requested model before routing. They match the exact name: a rule for
        <code className="mx-1 bg-surface-2 px-1 font-mono text-[12px] text-w-90">claude-opus-5</code>does not touch
        <code className="mx-1 bg-surface-2 px-1 font-mono text-[12px] text-w-90">cc/claude-opus-5</code>, so you can still pin an old version on purpose.
      </span>

      <form onSubmit={submit} className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[1fr_1fr_auto]" noValidate>
        <Input id="rule-from" label="Requested model" placeholder="claude-opus-5" value={form.from} onChange={onField("from")} error={fieldError.from} autoComplete="off" spellCheck={false} />
        <Input id="rule-to" label="Route to (provider/model)" placeholder="cc/claude-opus-5-5" value={form.to} onChange={onField("to")} error={fieldError.to} autoComplete="off" spellCheck={false} />
        <Button type="submit" icon="add" loading={saving} disabled={saving} className="sm:mt-[22px]">Add rule</Button>
      </form>

      {notice && (
        <div role="status" className={`px-3 py-2 text-xs ${notice.tone === "error" ? "bg-danger-soft text-danger" : "bg-highlight-soft text-highlight"}`}>
          {notice.text}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="ui-table min-w-[520px]">
          <thead>
            <tr>
              <th scope="col">Requested</th>
              <th scope="col">Routed to</th>
              <th scope="col" className="text-right">Hits</th>
              <th scope="col" className="text-right">Saved</th>
              <th scope="col">Last hit</th>
              <th scope="col"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {loadingRules ? (
              [0, 1, 2].map((row) => (
                <tr key={row} aria-hidden="true">
                  <td><Skeleton className="h-3 w-28" /></td>
                  <td><Skeleton className="h-3 w-32" /></td>
                  <td><Skeleton className="ml-auto h-3 w-10" /></td>
                  <td><Skeleton className="ml-auto h-3 w-12" /></td>
                  <td><Skeleton className="h-3 w-16" /></td>
                  <td><Skeleton className="ml-auto h-3 w-10" /></td>
                </tr>
              ))
            ) : !rules.length ? (
              <tr><td colSpan={6} className="py-6 text-center text-muted">
                No rules yet. Add one above, for example <code className="bg-surface-2 px-1 font-mono text-[12px]">claude-opus-5</code> to <code className="bg-surface-2 px-1 font-mono text-[12px]">cc/claude-opus-5-5</code>.
              </td></tr>
            ) : rules.map((r) => {
              const s = statsByRule[r.from];
              return (
                <tr key={r.from}>
                  <td className="font-mono text-[12px] text-w-70">{r.from}</td>
                  <td className="font-mono text-[12px] text-w-70">{r.to}</td>
                  <td className="text-right font-mono text-[12px] tabular-nums">{fmtInt(s?.requests || 0)}</td>
                  <td className={`text-right font-mono text-[12px] tabular-nums ${(s?.saved || 0) < 0 ? "text-danger" : ""}`}>{fmtUsd(s?.saved || 0)}</td>
                  <td className="font-mono text-[11px] text-muted">{s?.lastUsed ? fmtRelative(s.lastUsed) : "not in period"}</td>
                  <td className="text-right">
                    <Button size="xs" variant="ghost" icon="delete" onClick={() => setPendingDelete(r)} aria-label={`Delete rule ${r.from}`}>Delete</Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-2 border-t border-w-8 pt-3">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">// Requested vs. served</span>
          <span className="text-[11px] text-muted">{fmtInt(rewrittenCount)} requests rewritten</span>
        </div>
        {!rewrites.length ? (
          <span className="py-3 text-xs text-muted">No routed requests in this period.</span>
        ) : (
          <ul className="flex flex-col">
            {audit.map((r) => (
              <li key={`${r.requested}>${r.routed}`} className="flex min-w-0 items-center gap-2 border-b border-w-5 py-1.5 text-xs last:border-0">
                <span className="min-w-0 truncate font-mono text-w-90" title={r.requested}>{r.requested}</span>
                <span className="material-symbols-outlined shrink-0 text-[14px] text-muted" aria-hidden="true">arrow_forward</span>
                <span className="min-w-0 truncate font-mono text-w-90" title={r.routed || ""}>{r.routed || "-"}</span>
                {r.source && r.source !== "direct" && (
                  <Badge size="sm" variant={SOURCE_BADGE[r.source]?.variant || "default"}>{SOURCE_BADGE[r.source]?.label || r.source}</Badge>
                )}
                <span className="ml-auto shrink-0 tabular-nums text-muted">{fmtInt(r.requests)}</span>
              </li>
            ))}
          </ul>
        )}
        {rewrites.length > AUDIT_LIMIT && (
          <button type="button" onClick={() => setShowAll((v) => !v)} className="self-start text-xs font-medium text-muted hover:text-w-90">
            {showAll ? "Show less" : `Show all ${rewrites.length}`}
          </button>
        )}
      </div>
      </div>

      <ConfirmModal
        isOpen={!!pendingDelete}
        onClose={() => !deleting && setPendingDelete(null)}
        onConfirm={confirmDelete}
        title="Delete rule"
        message={pendingDelete ? `Requests for ${pendingDelete.from} will no longer be rewritten to ${pendingDelete.to}.` : ""}
        confirmText="Delete"
        loading={deleting}
      />
    </Card>
  );
}

RoutingPanel.propTypes = {
  rewrites: PropTypes.array.isRequired,
  ruleStats: PropTypes.array,
  onChanged: PropTypes.func,
};
