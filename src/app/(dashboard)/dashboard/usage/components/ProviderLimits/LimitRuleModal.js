"use client";

import { useEffect, useState } from "react";
import { Button, Modal, Select } from "@/shared/components/ui";
import ModelSelectModal from "@/shared/components/ModelSelectModal";
import { formatCompact, formatInt } from "@/shared/utils/format";
import { EFFORT_LEVELS } from "@/shared/utils/limitRuleModel.js";
import { runwayWithout } from "@/shared/utils/runway.js";
import { runwayDetail, runwayStatement } from "./runwayParts";
import { formatResetWhen } from "./utils";

const EFFORT_OPTIONS = [{ value: "", label: "No limit" }, ...EFFORT_LEVELS.map((level) => ({ value: level, label: `Up to ${level}` }))];
const LITTLE_OUTPUT = 0.15;
const FOREVER = "forever";
const RESET = "reset";

function Field({ label, hint, children }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium text-foreground">{label}</span>
      {children}
      {hint && <span className="text-[12px] text-muted">{hint}</span>}
    </div>
  );
}

export default function LimitRuleModal({ target, onClose, onSave, onRemove, saving }) {
  const { provider, label, entry, rule, runway } = target;
  const resetWhen = formatResetWhen(runway.resetAt);
  const [maxEffort, setMaxEffort] = useState(rule?.maxEffort || "");
  const [to, setTo] = useState(rule?.to || "");
  const [until, setUntil] = useState(rule ? (rule.until ? RESET : FOREVER) : resetWhen ? RESET : FOREVER);
  const [error, setError] = useState(null);
  const [picking, setPicking] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [aliases, setAliases] = useState({});

  useEffect(() => {
    fetch("/api/providers").then((r) => (r.ok ? r.json() : null)).then((d) => d && setAccounts((d.connections || []).filter((c) => c.isActive !== false))).catch(() => {});
    fetch("/api/models/alias").then((r) => (r.ok ? r.json() : null)).then((d) => d && setAliases(d.aliases || {})).catch(() => {});
  }, []);

  const empty = !maxEffort && !to;
  const top = entry.efforts[0];
  const historyHeavy = entry.requests > 0 && entry.outputShare < LITTLE_OUTPUT;
  const after = to && runway.state === "ends" ? runwayWithout(runway, entry.share) : null;
  const untilOptions = [
    ...(resetWhen ? [{ value: RESET, label: `Until the limit resets, ${resetWhen}` }] : []),
    { value: FOREVER, label: "Until I remove it" },
  ];

  const submit = async () => {
    setError(null);
    const keepEnd = rule?.until && until === RESET && !resetWhen;
    const message = await onSave({
      provider, model: entry.model, maxEffort: maxEffort || null, to: to || null,
      until: until === RESET ? (keepEnd ? rule.until : runway.resetAt) : null, onReset: until === RESET,
    });
    if (message) setError(message);
  };

  return (
    <>
      <Modal
        isOpen
        onClose={onClose}
        title={`Limit or reroute ${entry.model}`}
        footer={(
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            {rule && <Button variant="danger" onClick={() => onRemove(rule)} disabled={saving} className="mr-auto">Remove rule</Button>}
            <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button onClick={submit} disabled={empty || saving} loading={saving}>Save</Button>
          </div>
        )}
      >
        <div className="flex flex-col gap-5">
          <p className="text-[13px] text-muted">
            {entry.requests > 0
              ? `${formatInt(entry.requests)} requests and ${Math.round(entry.share * 100)}% of ${label} in the last 24 hours${top ? `, mostly with effort ${top.name}` : ""}.`
              : `No use of ${label} in the last 24 hours.`}
            {" "}The rule also applies when a combo uses this model.
          </p>
          {historyHeavy && (
            <p className="border border-w-10 bg-w-2 px-3 py-2 text-[13px] text-w-90">
              About {Math.round((1 - entry.outputShare) * 100)}% of the use is the chat history sent with every request, {formatCompact(entry.context)} tokens on average. A lower effort changes little here. Rerouting or compacting large chats saves more.
            </p>
          )}
          <Field label="Highest effort" hint="Requests that ask for more are lowered. Lower ones stay as they are.">
            <Select value={maxEffort} onChange={(event) => setMaxEffort(event.target.value)} options={EFFORT_OPTIONS} aria-label="Highest effort" />
          </Field>
          <Field label="Send to another model" hint={to && maxEffort ? "The highest effort also applies there." : null}>
            <div className="flex min-w-0 items-center gap-2">
              <span className={`min-w-0 flex-1 break-all border border-w-10 bg-w-2 px-3 py-1.5 text-[13px] ${to ? "text-foreground" : "text-muted"}`}>{to || "Stays on this model"}</span>
              <Button variant="secondary" onClick={() => setPicking(true)}>{to ? "Change" : "Choose"}</Button>
              {to && <Button variant="ghost" onClick={() => setTo("")}>Clear</Button>}
            </div>
          </Field>
          <Field label="How long">
            <Select value={until} onChange={(event) => setUntil(event.target.value)} options={untilOptions} aria-label="How long" />
          </Field>
          {after && (
            <p className="border border-w-10 bg-w-2 px-3 py-2 text-[13px] text-w-90">
              {label} now: {runwayStatement(runway).toLowerCase()}. With this rule: {runwayStatement(after).toLowerCase()}{runwayDetail(after) ? ` (${runwayDetail(after)})` : ""}.
            </p>
          )}
          {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
        </div>
      </Modal>
      {picking && (
        <ModelSelectModal
          isOpen
          onClose={() => setPicking(false)}
          onSelect={(model) => { setTo(model.value); setPicking(false); setError(null); }}
          selectedModel={to || null}
          activeProviders={accounts}
          modelAliases={aliases}
          title={`Send ${entry.model} to`}
        />
      )}
    </>
  );
}
