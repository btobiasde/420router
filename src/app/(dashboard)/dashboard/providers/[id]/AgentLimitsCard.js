"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Button, Card, Input, Modal, Skeleton } from "@/shared/components/ui";
import useVisiblePolling from "@/shared/hooks/useVisiblePolling";
import { useNotificationStore } from "@/store/notificationStore";
import {
  EMPTY_EDITS,
  LIMIT_ERROR,
  buildForm,
  editMax,
  editModel,
  isDirty,
  parseLimit,
  removeModel,
  resolveModelId,
  runningLabel,
  toPayload,
} from "./agentLimitsForm";

const REFRESH_MS = 5000;

async function requestLimits(providerId, options) {
  const res = await fetch(`/api/providers/${providerId}/agent-limits`, { cache: "no-store", ...options });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.success || !body.data) {
    throw new Error(body?.message || body?.error || "");
  }
  return body.data;
}

function limitError(value) {
  return parseLimit(value).valid ? "" : LIMIT_ERROR;
}

function AddModelModal({ isOpen, onClose, onAdd, options, takenIds, prefixes }) {
  const [query, setQuery] = useState("");
  const inputRef = useRef(null);
  const needle = query.trim().toLowerCase();
  const matches = options.filter((option) => (
    !takenIds.has(option.id)
    && (!needle || option.id.toLowerCase().includes(needle) || option.name.toLowerCase().includes(needle))
  ));
  const typedId = resolveModelId(query, options, prefixes);
  const isTaken = takenIds.has(typedId);
  const isKnown = options.some((option) => option.id === typedId);

  const close = () => {
    setQuery("");
    onClose();
  };

  const add = (id) => {
    onAdd(id);
    close();
  };

  const handleKeyDown = (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (!typedId || isTaken) return;
    add(isKnown || matches.length !== 1 ? typedId : matches[0].id);
  };

  return (
    <Modal isOpen={isOpen} onClose={close} title="Add model limit" size="md" initialFocusRef={inputRef}>
      <div className="flex flex-col gap-3">
        <Input
          id="agent-limit-model-search"
          label="Model"
          icon="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Search or type a model ID"
          autoComplete="off"
          spellCheck={false}
          ref={inputRef}
          hint={isTaken ? "This model already has a limit." : ""}
          inputClassName="font-mono"
        />
        {typedId && !isKnown && !isTaken && (
          <Button size="sm" variant="secondary" icon="add" className="self-start max-w-full" onClick={() => add(typedId)}>
            <span className="truncate">Use &quot;{typedId}&quot;</span>
          </Button>
        )}
        {matches.length > 0 ? (
          <ul className="max-h-72 overflow-y-auto border border-w-10 custom-scrollbar">
            {matches.map((option) => (
              <li key={option.id} className="border-b border-w-5 last:border-b-0">
                <button
                  type="button"
                  onClick={() => add(option.id)}
                  className="flex w-full min-w-0 flex-col px-3 py-1.5 text-left transition-[background-color,color] duration-150 ease-terminal hover:bg-w-5 focus-visible:bg-w-8 focus-visible:outline-none"
                >
                  <span className="break-all font-mono text-[12px] text-foreground">{option.id}</span>
                  {option.name !== option.id && <span className="break-all text-[11px] text-muted">{option.name}</span>}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-muted">No matching models.</p>
        )}
      </div>
    </Modal>
  );
}

AddModelModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  onAdd: PropTypes.func.isRequired,
  options: PropTypes.arrayOf(PropTypes.shape({ id: PropTypes.string.isRequired, name: PropTypes.string.isRequired })).isRequired,
  takenIds: PropTypes.instanceOf(Set).isRequired,
  prefixes: PropTypes.arrayOf(PropTypes.string).isRequired,
};

export default function AgentLimitsCard({ providerId, modelOptions, modelPrefixes }) {
  const notify = useNotificationStore();
  const [server, setServer] = useState(null);
  const [edits, setEdits] = useState(EMPTY_EDITS);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const versionRef = useRef(0);
  const pendingRef = useRef(null);

  const load = useCallback(() => {
    if (pendingRef.current) return pendingRef.current;
    const version = versionRef.current;
    pendingRef.current = requestLimits(providerId)
      .then((data) => {
        if (version !== versionRef.current) return;
        setServer(data);
        setFailed(false);
      })
      .catch(() => {
        if (version === versionRef.current) setFailed(true);
      })
      .finally(() => {
        pendingRef.current = null;
      });
    return pendingRef.current;
  }, [providerId]);

  useEffect(() => {
    load();
  }, [load]);

  useVisiblePolling(load, REFRESH_MS, server !== null);

  const retry = async () => {
    setRetrying(true);
    await load();
    setRetrying(false);
  };

  const form = buildForm(server, edits);
  const { valid, payload } = toPayload(form);
  const dirty = server !== null && isDirty(server, form);

  const save = async (event) => {
    event.preventDefault();
    if (!dirty || !valid || saving) return;
    setSaving(true);
    versionRef.current += 1;
    try {
      const data = await requestLimits(providerId, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      versionRef.current += 1;
      setServer(data);
      setEdits(EMPTY_EDITS);
      setFailed(false);
      notify.success("Agent limits saved");
    } catch (error) {
      notify.error(error.message || "Failed to save agent limits");
    } finally {
      setSaving(false);
    }
  };

  const retryButton = (
    <Button type="button" size="xs" variant="ghost" loading={retrying} onClick={retry}>
      Retry
    </Button>
  );

  const renderBody = () => {
    if (!server) {
      if (!failed) return <Skeleton className="h-8 w-full" />;
      return (
        <div role="status" className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
          <span>Agent limits are unavailable right now.</span>
          {retryButton}
        </div>
      );
    }

    return (
      <form onSubmit={save} noValidate className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
          <Input
            id="agent-limit-provider"
            label="Provider limit"
            inputMode="numeric"
            placeholder="No limit"
            value={form.max}
            onChange={(e) => setEdits((prev) => editMax(server, prev, e.target.value))}
            disabled={saving}
            error={limitError(form.max)}
            aria-invalid={!parseLimit(form.max).valid}
            className="w-full sm:w-64"
            inputClassName="font-mono"
          />
          <p className="font-mono text-[11px] text-muted sm:mt-5 sm:leading-8">
            {runningLabel(server.inFlight?.total, server.max)}
            {server.waiting > 0 && <span className="text-warning">{`, ${server.waiting} waiting`}</span>}
          </p>
        </div>

        <div className="flex flex-col gap-2 border-t border-w-8 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Model limits</span>
            <Button type="button" size="sm" variant="secondary" icon="add" disabled={saving} onClick={() => setShowAdd(true)}>
              Add model
            </Button>
          </div>
          {form.models.length === 0 ? (
            <p className="text-[12px] text-muted">No model limits. Every model shares the provider limit.</p>
          ) : (
            <ul className="flex flex-col">
              {form.models.map((row) => (
                <li key={row.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-w-5 py-2 last:border-b-0">
                  <code className="min-w-0 basis-full break-all font-mono text-[12px] text-w-70 sm:basis-0 sm:grow sm:leading-8">{row.id}</code>
                  <Input
                    aria-label={`Agent limit for ${row.id}`}
                    inputMode="numeric"
                    placeholder="No limit"
                    value={row.value}
                    onChange={(e) => setEdits((prev) => editModel(server, prev, row.id, e.target.value))}
                    disabled={saving}
                    error={limitError(row.value)}
                    aria-invalid={!parseLimit(row.value).valid}
                    className="w-32"
                    inputClassName="font-mono"
                  />
                  <span className="min-w-0 flex-1 font-mono text-[11px] leading-8 text-muted sm:w-28 sm:flex-none">
                    {runningLabel(server.inFlight?.models?.[row.id], server.models?.[row.id])}
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="danger"
                    icon="delete"
                    className="mt-1"
                    disabled={saving}
                    title="Remove model limit"
                    aria-label={`Remove limit for ${row.id}`}
                    onClick={() => setEdits((prev) => removeModel(server, prev, row.id))}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {failed && (
            <div role="status" className="flex items-center gap-2 text-[12px] text-muted">
              <span>Live numbers are not updating.</span>
              {retryButton}
            </div>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {dirty && <span role="status" className="text-[12px] text-warning">Unsaved changes</span>}
            {dirty && (
              <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => setEdits(EMPTY_EDITS)}>
                Discard
              </Button>
            )}
            <Button type="submit" size="sm" loading={saving} disabled={!dirty || !valid}>
              {saving ? "Saving..." : "Save"}
            </Button>
          </div>
        </div>
      </form>
    );
  };

  const hasLimits = server !== null && (server.max != null || Object.keys(server.models || {}).length > 0);
  const collapsible = server !== null && !hasLimits && !dirty;
  const showBody = server === null || expanded || hasLimits || dirty;

  return (
    <Card
      title="Limits for the whole provider"
      padding="md"
      action={collapsible ? (
        <Button
          type="button"
          size="xs"
          variant="secondary"
          icon={expanded ? "expand_less" : "expand_more"}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Hide" : "Set a limit"}
        </Button>
      ) : null}
    >
      <p className={`text-[12px] text-muted ${showBody ? "mb-3" : ""}`}>
        Optional. Caps all accounts of this provider together. The limit of a single account is set in the table above.
      </p>
      {showBody && renderBody()}
      <AddModelModal
        isOpen={showAdd}
        onClose={() => setShowAdd(false)}
        onAdd={(id) => setEdits((prev) => editModel(server, prev, id, ""))}
        options={modelOptions}
        takenIds={new Set(form.models.map((row) => row.id))}
        prefixes={modelPrefixes}
      />
    </Card>
  );
}

AgentLimitsCard.propTypes = {
  providerId: PropTypes.string.isRequired,
  modelOptions: PropTypes.arrayOf(PropTypes.shape({ id: PropTypes.string.isRequired, name: PropTypes.string.isRequired })).isRequired,
  modelPrefixes: PropTypes.arrayOf(PropTypes.string).isRequired,
};
