"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Card, Crosshairs, EmptyState, Input, PageHeader, Pagination, SegmentedControl, Select, Skeleton, Spinner, StatTile } from "@/shared/components/ui";
import TemplatesCard from "./components/TemplatesCard.js";
import {
  barColor,
  formatDateShort,
  formatUsd,
  pickMostUsedRule,
} from "./components/format.js";
import dynamic from "next/dynamic";
import { primeJson } from "@/shared/services/clientFetchCache";
import usePeekJson from "@/shared/hooks/usePeekJson";
import lazyDialog from "@/shared/components/lazyDialog";

const ACCOUNTS_URL = "/api/access/accounts";
const CATALOG_URL = "/api/access/catalog";
const UsersTab = dynamic(() => import("./components/UsersTab.js"), { loading: () => <Skeleton className="h-64 w-full" /> });
const AccountDrawer = lazyDialog(() => import("./components/AccountDrawer.js"));
const NewAccountModal = lazyDialog(() => import("./components/NewAccountModal.js"));
const ShareLinkModal = lazyDialog(() => import("@/app/share/ShareLinkModal.js"));

const PAGE_SIZE = 20;

async function readJson(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || body.error || "Request failed");
  return body;
}

function LimitStatus({ account }) {
  const rule = pickMostUsedRule(account.snapshot?.rules);
  if (!rule) return <span className="text-[12px] text-muted">No limit</span>;
  if (!(Number(rule.used) > 0)) return <span className="text-[12px] text-muted">{formatUsd(rule.amount)} per {rule.period}, nothing used</span>;
  const pct = Math.max(0, Math.min(100, Number(rule.pct) || 0));
  const label = rule.scope === "all" ? "Everything" : rule.target;
  return (
    <div className="flex flex-col gap-1 min-w-0" title={`${label}: ${formatUsd(rule.amount)} ${rule.period}`}>
      <span className="text-[11px] font-mono text-muted whitespace-nowrap">
        {formatUsd(rule.used)} / {formatUsd(rule.amount)} {rule.period}
      </span>
      <div className="h-1.5 w-28 bg-surface-2 overflow-hidden">
        <div className={`h-full ${barColor(pct)}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function AccountsView({ createSignal = 0 }) {
  const router = useRouter();
  const createSignalRef = useRef(createSignal);
  const peek = usePeekJson();
  const [cached] = useState(() => peek(ACCOUNTS_URL)?.data);
  const [accounts, setAccounts] = useState(cached?.accounts || []);
  const [unassignedKeys, setUnassignedKeys] = useState(cached?.unassignedKeys || []);
  const [templates, setTemplates] = useState(cached?.templates || []);
  const [catalog, setCatalog] = useState(() => peek(CATALOG_URL)?.data || { providers: [], models: [] });
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState({ key: "name", dir: "asc" });
  const [page, setPage] = useState(1);
  const [newOpen, setNewOpen] = useState(false);
  const [newPreset, setNewPreset] = useState({ name: "", key: null });
  useEffect(() => {
    if (createSignal !== createSignalRef.current) {
      createSignalRef.current = createSignal;
      if (createSignal) {
        setNewPreset({ name: "", key: null });
        setNewOpen(true);
      }
    }
  }, [createSignal]);
  const [selectedId, setSelectedId] = useState("");
  const [actionKey, setActionKey] = useState("");
  const [shareKey, setShareKey] = useState(null);

  const applyAccountData = useCallback((data) => {
    setAccounts(data.accounts || []);
    setUnassignedKeys(data.unassignedKeys || []);
    setTemplates(data.templates || []);
  }, []);

  const loadAccounts = useCallback(async () => {
    const res = await fetch(ACCOUNTS_URL, { cache: "no-store" });
    if (res.status === 401) {
      router.replace("/login");
      return null;
    }
    if (res.status === 403) {
      router.replace("/dashboard/account");
      return null;
    }
    const body = await readJson(res);
    const data = body.data || {};
    primeJson(ACCOUNTS_URL, body);
    applyAccountData(data);
    return data;
  }, [applyAccountData, router]);

  const refreshAccounts = useCallback(async () => {
    try {
      return await loadAccounts();
    } catch (err) {
      setError(err.message || "Failed to load accounts");
      return null;
    }
  }, [loadAccounts]);

  useEffect(() => {
    let cancelled = false;
    async function loadAll() {
      try {
        const [accountsRes, catalogRes] = await Promise.all([
          fetch(ACCOUNTS_URL, { cache: "no-store" }),
          fetch(CATALOG_URL, { cache: "no-store" }),
        ]);
        if (accountsRes.status === 401 || catalogRes.status === 401) {
          router.replace("/login");
          return;
        }
        if (accountsRes.status === 403 || catalogRes.status === 403) {
          router.replace("/dashboard/account");
          return;
        }
        const accountsBody = await readJson(accountsRes);
        const catalogBody = await readJson(catalogRes);
        if (cancelled) return;
        primeJson(ACCOUNTS_URL, accountsBody);
        primeJson(CATALOG_URL, catalogBody);
        applyAccountData(accountsBody.data || {});
        setCatalog(catalogBody.data || { providers: [], models: [] });
      } catch (err) {
        if (!cancelled) setError(err.message || "Failed to load access");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadAll();
    return () => { cancelled = true; };
  }, [applyAccountData, router]);

  useEffect(() => {
    setPage(1);
  }, [query, sort]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? accounts.filter((account) => {
          const haystack = [
            account.name,
            account.username,
            account.note || "",
            ...(account.keys || []).map((key) => key.name || ""),
          ].join(" ").toLowerCase();
          return haystack.includes(q);
        })
      : [...accounts];
    const dir = sort.dir === "desc" ? -1 : 1;
    list.sort((a, b) => {
      if (sort.key === "monthSpend") {
        return ((a.monthSpend || 0) - (b.monthSpend || 0)) * dir || (a.name || "").localeCompare(b.name || "");
      }
      return (a.name || "").localeCompare(b.name || "") * dir;
    });
    return list;
  }, [accounts, query, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const selectedAccount = accounts.find((account) => account.id === selectedId) || null;

  const kpis = useMemo(() => {
    const allKeys = [...accounts.flatMap((account) => account.keys || []), ...unassignedKeys];
    const activeKeys = allKeys.filter((key) => key.isActive).length;
    const activeAccounts = accounts.filter((account) => account.isActive).length;
    const spend = accounts.reduce((sum, account) => sum + (Number(account.monthSpend) || 0), 0)
      + unassignedKeys.reduce((sum, key) => sum + (Number(key.monthSpend) || 0), 0);
    const atLimit = accounts.filter((account) =>
      (account.snapshot?.rules || []).some((rule) => (Number(rule.used) || 0) >= (Number(rule.amount) || Infinity))
    ).length;
    return { activeKeys, activeAccounts, spend, atLimit };
  }, [accounts, unassignedKeys]);

  function toggleSort(key) {
    setSort((current) => {
      if (current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
      return { key, dir: key === "monthSpend" ? "desc" : "asc" };
    });
  }

  function sortIcon(key) {
    if (sort.key !== key) return "unfold_more";
    return sort.dir === "asc" ? "arrow_upward" : "arrow_downward";
  }

  async function assignKey(key, accountId) {
    if (!accountId) return;
    setActionKey(key.id);
    setError("");
    setNotice("");
    try {
      const body = await readJson(await fetch(`/api/access/accounts/${accountId}/keys/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyId: key.id }),
      }));
      const accountName = body.data?.account?.name || accounts.find((item) => item.id === accountId)?.name || "account";
      await refreshAccounts();
      setNotice(`Key "${key.name}" assigned to ${accountName}.`);
    } catch (err) {
      setError(err.message || "Failed to assign key");
    } finally {
      setActionKey("");
    }
  }

  async function handleAccountCreated() {
    await refreshAccounts();
  }

  async function handleRefreshFromDrawer() {
    await refreshAccounts();
  }

  async function handleAccountDeleted(account) {
    setSelectedId("");
    setNotice(`Account "${account.name}" deleted. Its keys were deactivated.`);
    await refreshAccounts();
  }

  const drawerOpen = !!selectedId;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          id="access-search"
          icon="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search accounts"
          aria-label="Search accounts"
          className="sm:w-64"
        />
      </div>

      {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}
      {notice ? <p role="status" className="text-[12px] text-muted">{notice}</p> : null}

      {loading ? (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="flex flex-col gap-1 border border-w-10 bg-surface px-5 pb-5 pt-[18px]">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-7 w-28" />
                <Skeleton className="h-4 w-32" />
              </div>
            ))}
          </div>
          <div className="border border-w-10 bg-surface">
            <div className="flex h-11 items-center border-b border-w-8 px-4">
              <Skeleton className="h-3 w-24" />
            </div>
            <div className="flex h-9 items-center gap-6 border-b border-w-10 bg-w-5 px-4">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-10" />
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-3 w-14" />
            </div>
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="flex h-14 items-center gap-6 border-b border-w-5 px-4 last:border-b-0">
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-3.5 w-40" />
                  <Skeleton className="h-3 w-24" />
                </div>
                <Skeleton className="h-3 w-8" />
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-3 w-28" />
                <Skeleton className="h-5 w-16" />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div className="relative grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-4">
            <Crosshairs corners={["tl", "br"]} />
            <StatTile label="Accounts" value={accounts.length} subtitle={`${kpis.activeAccounts} active`} className="min-w-0" />
            <StatTile label="Active keys" value={kpis.activeKeys} subtitle="Across accounts and unassigned" className="min-w-0" />
            <StatTile label="Spend this month" value={formatUsd(kpis.spend)} subtitle="At list price" className="min-w-0" />
            <StatTile
              label="Accounts at limit"
              value={<span className={kpis.atLimit > 0 ? "text-danger" : undefined}>{kpis.atLimit}</span>}
              subtitle="Spend limit reached"
              className="min-w-0"
            />
          </div>

          <Card
            title="Accounts"
            subtitle={accounts.length ? `${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}` : undefined}
            icon="group"
            padding="none"
          >
            {accounts.length === 0 ? (
              <EmptyState
                icon="group_add"
                title="No accounts yet"
                description="Create an account to group API keys under one spend limit. Its first API key is created right away, so you can hand it over immediately."
                action={(
                  <Button type="button" icon="add" onClick={() => setNewOpen(true)}>
                    New account
                  </Button>
                )}
              />
            ) : filtered.length === 0 ? (
              <EmptyState
                icon="search_off"
                title="No accounts found"
                description="No accounts match your search."
                action={<Button type="button" size="sm" variant="ghost" onClick={() => setQuery("")}>Clear search</Button>}
              />
            ) : (
              <>
                <div className="hidden sm:block overflow-x-auto">
                  <table className="ui-table">
                    <thead>
                      <tr>
                        <th aria-sort={sort.key === "name" ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                          <button type="button" className="inline-flex items-center gap-1 font-[inherit] uppercase tracking-[0.02em] hover:text-foreground" onClick={() => toggleSort("name")}>
                            Account
                            <span className="material-symbols-outlined text-[14px]">{sortIcon("name")}</span>
                          </button>
                        </th>
                        <th>Keys</th>
                        <th aria-sort={sort.key === "monthSpend" ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                          <button type="button" className="inline-flex items-center gap-1 font-[inherit] uppercase tracking-[0.02em] hover:text-foreground" onClick={() => toggleSort("monthSpend")}>
                            This month
                            <span className="material-symbols-outlined text-[14px]">{sortIcon("monthSpend")}</span>
                          </button>
                        </th>
                        <th>Limit status</th>
                        <th>Status</th>
                        <th className="text-right"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {paged.map((account) => (
                        <tr key={account.id}>
                          <td>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[13px] font-medium leading-5 text-foreground truncate">{account.name}</span>
                                {account.loginEnabled ? <Badge variant="primary" size="sm">login</Badge> : null}
                              </div>
                              <span className="text-[11px] font-mono text-muted">@{account.username}</span>
                            </div>
                          </td>
                          <td className="text-[13px] text-muted" title={`${account.keysActive} active`}>
                            {account.keys?.length || 0}
                          </td>
                          <td className="font-mono text-[12px] text-foreground whitespace-nowrap">
                            {formatUsd(account.monthSpend)}
                          </td>
                          <td>
                            <LimitStatus account={account} />
                          </td>
                          <td>
                            <Badge variant={account.isActive ? "success" : "default"} size="sm">
                              {account.isActive ? "Active" : "Disabled"}
                            </Badge>
                          </td>
                          <td className="text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              aria-label={`Edit ${account.name}`}
                              onClick={() => setSelectedId(account.id)}
                            >
                              Edit
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="sm:hidden flex flex-col gap-2 p-3">
                  {paged.map((account) => (
                    <article key={account.id} className="border border-w-10 bg-well p-3 flex flex-col gap-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[13px] font-medium text-foreground truncate">{account.name}</span>
                            {account.loginEnabled ? <Badge variant="primary" size="sm">login</Badge> : null}
                          </div>
                          <span className="text-[11px] font-mono text-muted">@{account.username}</span>
                        </div>
                        <Badge variant={account.isActive ? "success" : "default"} size="sm">
                          {account.isActive ? "Active" : "Disabled"}
                        </Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[12px]">
                        <div>
                          <p className="text-[11px] text-muted">This month</p>
                          <p className="font-mono text-foreground">{formatUsd(account.monthSpend)}</p>
                        </div>
                        <div>
                          <p className="text-[11px] text-muted">Keys</p>
                          <p className="text-foreground">{account.keys?.length || 0}</p>
                        </div>
                      </div>
                      <LimitStatus account={account} />
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        aria-label={`Edit ${account.name}`}
                        onClick={() => setSelectedId(account.id)}
                      >
                        Edit
                      </Button>
                    </article>
                  ))}
                </div>

                {filtered.length > PAGE_SIZE ? (
                  <Pagination
                    currentPage={page}
                    pageSize={PAGE_SIZE}
                    totalItems={filtered.length}
                    onPageChange={setPage}
                  />
                ) : null}
              </>
            )}
          </Card>

          <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
            <Card
              title="Unassigned keys"
              subtitle="Keys without an account have no spend limits."
              icon="key"
            >
              {unassignedKeys.length ? (
                <div className="flex flex-col">
                  {unassignedKeys.map((key) => (
                    <div
                      key={key.id}
                      className="flex flex-col gap-2 py-2.5 border-b border-w-5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-[13px] text-foreground truncate">{key.name}</p>
                          {!key.isActive ? <Badge size="sm">Inactive</Badge> : null}
                        </div>
                        <code className="block text-[11px] font-mono text-muted break-all">{key.maskedKey}</code>
                        <p className="text-[11px] text-muted">
                          Last used: {formatDateShort(key.lastUsed)}
                          <span> - </span>
                          {formatUsd(key.monthSpend)} this month
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => setShareKey(key)}
                        >
                          Share link
                        </Button>
                        {actionKey === key.id ? <Spinner size="sm" /> : null}
                        {accounts.length ? (
                          <Select
                            options={accounts.map((account) => ({ value: account.id, label: account.name }))}
                            value=""
                            onChange={(event) => assignKey(key, event.target.value)}
                            placeholder="Assign to account..."
                            aria-label={`Assign ${key.name} to an account`}
                            disabled={!!actionKey}
                            className="sm:w-56"
                          />
                        ) : null}
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          icon="person_add"
                          onClick={() => {
                            setNewPreset({ name: key.name || "", key });
                            setNewOpen(true);
                          }}
                        >
                          Create account
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[12px] text-muted">All keys are assigned to an account.</p>
              )}
            </Card>

            <TemplatesCard templates={templates} catalog={catalog} onChanged={refreshAccounts} />
          </div>
        </>
      )}

      <ShareLinkModal
        isOpen={!!shareKey}
        onClose={() => setShareKey(null)}
        apiKey={shareKey}
      />

      <NewAccountModal
        isOpen={newOpen}
        onClose={() => setNewOpen(false)}
        templates={templates}
        catalog={catalog}
        onCreated={handleAccountCreated}
        initialName={newPreset.name}
        assignKey={newPreset.key}
      />

      <AccountDrawer
        account={selectedAccount}
        isOpen={drawerOpen}
        onClose={() => setSelectedId("")}
        templates={templates}
        catalog={catalog}
        onRefresh={handleRefreshFromDrawer}
        onDeleted={handleAccountDeleted}
      />
    </div>
  );
}

const ACCESS_TABS = [
  { value: "accounts", label: "Accounts" },
  { value: "users", label: "Users" },
];

export default function AccessPage() {
  const [tab, setTab] = useState("accounts");
  const [createSignal, setCreateSignal] = useState(0);

  return (
    <div className="flex min-w-0 flex-col gap-10">
      <PageHeader
        title="People and spend"
        description="Accounts, users and spend limits for API keys."
        actions={
          <Button type="button" size="sm" icon="add" onClick={() => setCreateSignal((value) => value + 1)}>
            {tab === "accounts" ? "New account" : "New user"}
          </Button>
        }
      />
      <div className="flex flex-col gap-6">
        <SegmentedControl
          options={ACCESS_TABS}
          value={tab}
          onChange={(next) => {
            setTab(next);
            setCreateSignal(0);
          }}
          className="self-start"
        />
        {tab === "accounts" ? <AccountsView createSignal={createSignal} /> : <UsersTab createSignal={createSignal} />}
      </div>
    </div>
  );
}
