"use client";

import { useCallback, useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Card, Badge, Button } from "@/shared/components/ui";
import { useNotificationStore } from "@/store/notificationStore";

const BLOCKED_HEADERS = ["host", "content-length", "content-type", "connection", "transfer-encoding", "authorization", "cookie"];
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;
const INPUT_CLASS = "h-8 border border-w-10 bg-well px-2.5 font-mono text-[12px] text-foreground placeholder:text-faint hover:border-w-16 focus:border-w-40 focus:outline-none";

export default function CustomConfigCard({ providerId }) {
  const notify = useNotificationStore();
  const [expanded, setExpanded] = useState(false);
  const [rows, setRows] = useState([{ name: "", value: "" }]);
  const [builtin, setBuiltin] = useState({});
  const [hasOverride, setHasOverride] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/providers/${providerId}/overrides`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const builtinHeaders = data.builtinHeaders || {};
        const effective = { ...builtinHeaders, ...(data.headers || {}) };
        const headerRows = Object.entries(effective).map(([name, value]) => ({ name, value }));
        setBuiltin(builtinHeaders);
        setRows(headerRows.length ? headerRows : [{ name: "", value: "" }]);
        setHasOverride(Object.keys(data.headers || {}).length > 0);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [providerId]);

  const setRow = (i, field, value) => {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)));
  };

  const save = useCallback(async () => {
    const headers = {};
    for (const r of rows.filter((r) => r.name.trim())) {
      const name = r.name.trim();
      if (!HEADER_NAME_RE.test(name)) {
        notify.error(`Invalid header name: ${name}`);
        return;
      }
      if (BLOCKED_HEADERS.includes(name.toLowerCase())) {
        notify.error(`Header ${name} cannot be overridden`);
        return;
      }
      if (name in headers) {
        notify.error(`Duplicate header name: ${name}`);
        return;
      }
      if (r.value !== builtin[name]) headers[name] = r.value;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/providers/${providerId}/overrides`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ headers }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        notify.error(err.error || "Failed to save");
        return;
      }
      setHasOverride(Object.keys(headers).length > 0);
      notify.success("Custom headers saved");
    } catch (error) {
      console.error("Error saving custom headers:", error);
      notify.error("Failed to save custom headers");
    } finally {
      setSaving(false);
    }
  }, [rows, builtin, providerId, notify]);

  const resetToBuiltin = () => {
    setRows(Object.entries(builtin).map(([name, value]) => ({ name, value })));
  };

  if (Object.keys(builtin).length === 0 && !hasOverride) return null;

  return (
    <section className="flex flex-col gap-4">
    <h2 className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">// CONFIG</h2>
    <Card title="CUSTOM HEADERS" padding="none">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-2"
      >
        <span className="flex items-center gap-2 text-[13px] text-foreground">
          <span className="material-symbols-outlined text-[16px] text-icon">tune</span>
          Request header overrides
          {hasOverride && (
            <Badge variant="highlight" size="sm" dot>Active</Badge>
          )}
        </span>
        <span className="material-symbols-outlined text-[18px] text-muted">
          {expanded ? "expand_less" : "expand_more"}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-w-8 p-4">
          <div className="flex flex-col gap-2">
            {rows.map((row, i) => {
              const overridden = row.name.trim() in builtin && row.value !== builtin[row.name.trim()];
              return (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={row.name}
                    onChange={(e) => setRow(i, "name", e.target.value)}
                    placeholder="Header-Name"
                    spellCheck={false}
                    className={`w-44 ${INPUT_CLASS}`}
                  />
                  <input
                    value={row.value}
                    onChange={(e) => setRow(i, "value", e.target.value)}
                    placeholder="Value"
                    spellCheck={false}
                    title={overridden ? "Overridden" : row.name.trim() in builtin ? "Registry default" : ""}
                    className={`min-w-0 flex-1 ${INPUT_CLASS} ${overridden ? "border-warning/60" : "border-w-10"}`}
                  />
                  <Button
                    size="xs"
                    variant="danger"
                    icon="delete"
                    title="Remove header"
                    aria-label="Remove header"
                    onClick={() => setRows((prev) => (prev.length > 1 ? prev.filter((_, idx) => idx !== i) : [{ name: "", value: "" }]))}
                  />
                </div>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between gap-2">
            <Button
              size="sm"
              variant="ghost"
              icon="add"
              onClick={() => setRows((prev) => [...prev, { name: "", value: "" }])}
            >
              Add header
            </Button>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" disabled={saving} onClick={resetToBuiltin}>
                Reset
              </Button>
              <Button size="sm" disabled={saving} loading={saving} onClick={save}>
                {saving ? "Saving..." : "Save"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
    </section>
  );
}

CustomConfigCard.propTypes = {
  providerId: PropTypes.string.isRequired,
};
