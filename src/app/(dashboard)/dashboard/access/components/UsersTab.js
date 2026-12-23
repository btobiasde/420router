"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Card, EmptyState, Input, Pagination, SegmentedControl, Skeleton } from "@/shared/components/ui";
import AccountDrawer from "./AccountDrawer.js";
import NewUserModal from "./NewUserModal.js";
import UserDrawer from "./UserDrawer.js";
import { formatDateShort, formatDateTime, formatUsd } from "./format.js";

const PAGE_SIZE = 20;

const ROLE_FILTERS = [
  { value: "all", label: "All" },
  { value: "admin", label: "Admin" },
  { value: "operator", label: "Operator" },
  { value: "user", label: "User" },
];
const ROLE_LABELS = { admin: "Admin", operator: "Operator", user: "User" };

const STATUS_FILTERS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "locked", label: "Locked" },
];

const ACTION_LABELS = {
  user_created: "User created",
  user_deleted: "User deleted",
  role_changed: "Role changed",
  locked: "Locked",
  unlocked: "Unlocked",
  login_enabled: "Login enabled",
  login_disabled: "Login disabled",
  password_reset: "Password reset",
  discord_changed: "Discord changed",
  username_changed: "Username changed",
};

async function readJson(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || body.error || "Request failed");
  return body;
}

function sortIcon(sort, key) {
  if (sort.key !== key) return "unfold_more";
  return sort.dir === "asc" ? "arrow_upward" : "arrow_downward";
}

export default function UsersTab({ createSignal = 0 }) {
  const router = useRouter();
  const createSignalRef = useRef(createSignal);
  const [users, setUsers] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [catalog, setCatalog] = useState({ providers: [], models: [] });
  const [audit, setAudit] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sort, setSort] = useState({ key: "username", dir: "asc" });
  const [page, setPage] = useState(1);
  const [newOpen, setNewOpen] = useState(false);
  useEffect(() => {
    if (createSignal !== createSignalRef.current) {
      createSignalRef.current = createSignal;
      if (createSignal) setNewOpen(true);
    }
  }, [createSignal]);
  const [selectedId, setSelectedId] = useState("");
  const [manageKeysId, setManageKeysId] = useState("");
  const [activityOpen, setActivityOpen] = useState(false);

  const handleStatuses = useCallback((status) => {
    if (status === 401) {
      router.replace("/login");
      return true;
    }
    if (status === 403) {
      router.replace("/dashboard/account");
      return true;
    }
    return false;
  }, [router]);

  const applyAccounts = useCallback((data) => {
    setAccounts(data.accounts || []);
    setTemplates(data.templates || []);
  }, []);

  const loadUsers = useCallback(async () => {
    const res = await fetch("/api/access/users-admin", { cache: "no-store" });
    if (handleStatuses(res.status)) return null;
    const body = await readJson(res);
    setUsers(body.data?.users || []);
    return body.data?.users || [];
  }, [handleStatuses]);

  const loadAudit = useCallback(async () => {
    const res = await fetch("/api/access/audit?limit=50", { cache: "no-store" });
    if (handleStatuses(res.status)) return null;
    const body = await readJson(res);
    setAudit(body.data?.entries || []);
    return body.data?.entries || [];
  }, [handleStatuses]);

  const loadAccounts = useCallback(async () => {
    const res = await fetch("/api/access/accounts", { cache: "no-store" });
    if (handleStatuses(res.status)) return null;
    const body = await readJson(res);
    const data = body.data || {};
    applyAccounts(data);
    return data;
  }, [applyAccounts, handleStatuses]);

  const refreshUsers = useCallback(async () => {
    try {
      await Promise.all([loadUsers(), loadAudit()]);
    } catch (err) {
      setError(err.message || "Failed to load users");
    }
  }, [loadAudit, loadUsers]);

  const refreshAccountsForDrawer = useCallback(async () => {
    try {
      const data = await loadAccounts();
      await loadUsers();
      return data;
    } catch (err) {
      setError(err.message || "Failed to load account");
      return null;
    }
  }, [loadAccounts, loadUsers]);

  useEffect(() => {
    let cancelled = false;
    async function loadAll() {
      try {
        const [usersRes, auditRes, accountsRes, catalogRes] = await Promise.all([
          fetch("/api/access/users-admin", { cache: "no-store" }),
          fetch("/api/access/audit?limit=50", { cache: "no-store" }),
          fetch("/api/access/accounts", { cache: "no-store" }),
          fetch("/api/access/catalog", { cache: "no-store" }),
        ]);
        if (cancelled) return;
        if (usersRes.status === 401 || auditRes.status === 401 || accountsRes.status === 401 || catalogRes.status === 401) {
          router.replace("/login");
          return;
        }
        if (usersRes.status === 403 || auditRes.status === 403 || accountsRes.status === 403 || catalogRes.status === 403) {
          router.replace("/dashboard/account");
          return;
        }
        const usersBody = await readJson(usersRes);
        const auditBody = await readJson(auditRes);
        const accountsBody = await readJson(accountsRes);
        const catalogBody = await readJson(catalogRes);
        if (cancelled) return;
        setUsers(usersBody.data?.users || []);
        setAudit(auditBody.data?.entries || []);
        applyAccounts(accountsBody.data || {});
        setCatalog(catalogBody.data || { providers: [], models: [] });
      } catch (err) {
        if (!cancelled) setError(err.message || "Failed to load users");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadAll();
    return () => { cancelled = true; };
  }, [applyAccounts, router]);

  useEffect(() => {
    setPage(1);
  }, [query, roleFilter, statusFilter, sort]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = users.filter((user) => {
      if (roleFilter !== "all" && user.role !== roleFilter) return false;
      if (statusFilter === "active" && !user.isActive) return false;
      if (statusFilter === "locked" && user.isActive) return false;
      if (!q) return true;
      return [user.username, user.displayName || "", user.discordId || ""].join(" ").toLowerCase().includes(q);
    });
    const dir = sort.dir === "desc" ? -1 : 1;
    list.sort((a, b) => {
      if (sort.key === "monthSpend") {
        return ((a.monthSpend || 0) - (b.monthSpend || 0)) * dir || a.username.localeCompare(b.username);
      }
      if (sort.key === "role") {
        return a.role.localeCompare(b.role) * dir || a.username.localeCompare(b.username);
      }
      if (sort.key === "lastLoginAt") {
        return String(a.lastLoginAt || "").localeCompare(String(b.lastLoginAt || "")) * dir || a.username.localeCompare(b.username);
      }
      if (sort.key === "createdAt") {
        return String(a.createdAt || "").localeCompare(String(b.createdAt || "")) * dir || a.username.localeCompare(b.username);
      }
      return a.username.localeCompare(b.username) * dir;
    });
    return list;
  }, [users, query, roleFilter, statusFilter, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const selectedUser = users.find((user) => user.id === selectedId) || null;
  const managedAccount = accounts.find((account) => account.id === manageKeysId) || null;

  function toggleSort(key) {
    setSort((current) => {
      if (current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
      return { key, dir: key === "monthSpend" || key === "lastLoginAt" || key === "createdAt" ? "desc" : "asc" };
    });
  }

  async function handleChanged(message) {
    if (message) setNotice(message);
    await refreshUsers();
  }

  async function handleDeleted(user) {
    setSelectedId("");
    setNotice(`User "${user.displayName || user.username}" deleted.`);
    await refreshUsers();
  }

  const renderSortButton = (key, label) => (
    <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort(key)}>
      {label}
      <span className="material-symbols-outlined text-[14px]">{sortIcon(sort, key)}</span>
    </button>
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          id="users-search"
          icon="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search users"
          aria-label="Search users"
          className="sm:w-64"
        />
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted">Role</span>
            <SegmentedControl options={ROLE_FILTERS} value={roleFilter} onChange={setRoleFilter} size="sm" />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted">Status</span>
            <SegmentedControl options={STATUS_FILTERS} value={statusFilter} onChange={setStatusFilter} size="sm" />
          </div>
        </div>
      </div>

      {error ? <p role="alert" className="text-[12px] text-danger">{error}</p> : null}
      {notice ? <p role="status" className="text-[12px] text-muted">{notice}</p> : null}

      {loading ? (
        <div className="border border-w-10 bg-surface">
          <div className="flex h-11 items-center border-b border-w-8 px-4">
            <Skeleton className="h-3 w-20" />
          </div>
          <div className="flex h-9 items-center gap-6 border-b border-w-10 bg-w-5 px-4">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-14" />
            <Skeleton className="h-3 w-14" />
            <Skeleton className="h-3 w-12" />
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-3 w-16" />
          </div>
          {[0, 1, 2, 3].map((item) => (
            <div key={item} className="flex h-14 items-center gap-6 border-b border-w-5 px-4 last:border-b-0">
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-3.5 w-36" />
                <Skeleton className="h-3 w-24" />
              </div>
              <Skeleton className="h-5 w-14" />
              <Skeleton className="h-5 w-14" />
              <Skeleton className="h-3 w-12" />
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
      ) : (
        <>
          <Card
            title="Users"
            subtitle={users.length ? `${users.length} ${users.length === 1 ? "user" : "users"}` : undefined}
            icon="group"
            padding="none"
          >
            {users.length === 0 ? (
              <EmptyState
                icon="person_add"
                title="No users yet"
                description="Create a user to grant dashboard access, limit spend, or manage API keys."
                action={(
                  <Button type="button" icon="add" onClick={() => setNewOpen(true)}>
                    New user
                  </Button>
                )}
              />
            ) : filtered.length === 0 ? (
              <EmptyState
                icon="search_off"
                title="No users found"
                description="No users match your filters."
                action={(
                  <Button type="button" size="sm" variant="ghost" onClick={() => {
                    setQuery("");
                    setRoleFilter("all");
                    setStatusFilter("all");
                  }}>
                    Clear filters
                  </Button>
                )}
              />
            ) : (
              <>
                <div className="hidden sm:block overflow-x-auto">
                  <table className="ui-table">
                    <thead>
                      <tr>
                        <th aria-sort={sort.key === "username" ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                          {renderSortButton("username", "Username")}
                        </th>
                        <th aria-sort={sort.key === "role" ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                          {renderSortButton("role", "Role")}
                        </th>
                        <th>Status</th>
                        <th>Login</th>
                        <th>Template</th>
                        <th>Keys</th>
                        <th aria-sort={sort.key === "monthSpend" ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                          {renderSortButton("monthSpend", "Spend this month")}
                        </th>
                        <th aria-sort={sort.key === "lastLoginAt" ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                          {renderSortButton("lastLoginAt", "Last login")}
                        </th>
                        <th>Discord</th>
                        <th aria-sort={sort.key === "createdAt" ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                          {renderSortButton("createdAt", "Created")}
                        </th>
                        <th className="text-right"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {paged.map((user) => (
                        <tr key={user.id}>
                          <td>
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium leading-5 text-foreground truncate">{user.displayName || user.username}</div>
                              <div className="text-[11px] font-mono text-muted">@{user.username}</div>
                            </div>
                          </td>
                          <td>
                            <Badge variant={user.role === "admin" ? "primary" : "default"} size="sm">
                              {ROLE_LABELS[user.role] || "User"}
                            </Badge>
                          </td>
                          <td>
                            <Badge variant={user.isActive ? "success" : "default"} size="sm">
                              {user.isActive ? "Active" : "Locked"}
                            </Badge>
                          </td>
                          <td className="text-[12px] text-muted">
                            {user.loginEnabled ? "On" : "Off"}
                          </td>
                          <td className="text-[12px] text-muted">
                            {user.planName || "-"}
                          </td>
                          <td className="text-[13px] text-muted">
                            {user.keyCount || 0}
                          </td>
                          <td className="text-[13px] font-mono text-foreground whitespace-nowrap">
                            {formatUsd(user.monthSpend)}
                          </td>
                          <td className="text-[12px] text-muted whitespace-nowrap">
                            {formatDateTime(user.lastLoginAt)}
                          </td>
                          <td>
                            {user.discordId ? (
                              <Badge variant="primary" size="sm">Linked</Badge>
                            ) : (
                              <span className="text-[12px] text-muted">-</span>
                            )}
                          </td>
                          <td className="text-[12px] text-muted whitespace-nowrap">
                            {formatDateShort(user.createdAt)}
                          </td>
                          <td className="text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              aria-label={`Edit ${user.username}`}
                              onClick={() => setSelectedId(user.id)}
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
                  {paged.map((user) => (
                    <article key={user.id} className="border border-w-10 bg-well p-3 flex flex-col gap-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-foreground truncate">{user.displayName || user.username}</div>
                          <span className="text-[11px] font-mono text-muted">@{user.username}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Badge variant={user.role === "admin" ? "primary" : "default"} size="sm">
                            {ROLE_LABELS[user.role] || "User"}
                          </Badge>
                          <Badge variant={user.isActive ? "success" : "default"} size="sm">
                            {user.isActive ? "Active" : "Locked"}
                          </Badge>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[12px]">
                        <div>
                          <p className="text-[11px] text-muted">Spend this month</p>
                          <p className="font-mono text-foreground">{formatUsd(user.monthSpend)}</p>
                        </div>
                        <div>
                          <p className="text-[11px] text-muted">Last login</p>
                          <p className="text-foreground">{formatDateTime(user.lastLoginAt)}</p>
                        </div>
                        <div>
                          <p className="text-[11px] text-muted">Template</p>
                          <p className="text-foreground">{user.planName || "-"}</p>
                        </div>
                        <div>
                          <p className="text-[11px] text-muted">Keys</p>
                          <p className="text-foreground">{user.keyCount || 0}</p>
                        </div>
                        <div>
                          <p className="text-[11px] text-muted">Login</p>
                          <p className="text-foreground">{user.loginEnabled ? "On" : "Off"}</p>
                        </div>
                        <div>
                          <p className="text-[11px] text-muted">Discord</p>
                          <p className="text-foreground">{user.discordId ? "Linked" : "-"}</p>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        aria-label={`Edit ${user.username}`}
                        onClick={() => setSelectedId(user.id)}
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

          <Card
            title="Activity"
            subtitle={`Last ${audit.length} admin ${audit.length === 1 ? "action" : "actions"}`}
            icon="history"
            padding="none"
            action={(
              <Button
                type="button"
                size="sm"
                variant="ghost"
                icon={activityOpen ? "expand_less" : "expand_more"}
                aria-expanded={activityOpen}
                onClick={() => setActivityOpen((open) => !open)}
              >
                {activityOpen ? "Hide" : "Show"}
              </Button>
            )}
          >
            {activityOpen ? (
              audit.length ? (
                <div className="overflow-x-auto">
                  <table className="ui-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Actor</th>
                        <th>Action</th>
                        <th>Target</th>
                        <th>Detail</th>
                      </tr>
                    </thead>
                    <tbody>
                      {audit.map((entry) => (
                        <tr key={entry.id}>
                          <td className="text-[11px] text-muted whitespace-nowrap">
                            {formatDateTime(entry.at)}
                          </td>
                          <td className="text-[12px] text-foreground">
                            {entry.actorUsername || "-"}
                          </td>
                          <td className="text-[12px] text-foreground whitespace-nowrap">
                            {ACTION_LABELS[entry.action] || entry.action}
                          </td>
                          <td className="text-[12px] font-mono text-muted">
                            {entry.targetUsername || "-"}
                          </td>
                          <td className="text-[12px] text-muted">
                            {entry.detail || "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-4">
                  <p className="text-[12px] text-muted">No activity recorded yet.</p>
                </div>
              )
            ) : (
              <div className="p-4">
                <p className="text-[12px] text-muted">Expand to see the last 50 admin actions.</p>
              </div>
            )}
          </Card>
        </>
      )}

      <NewUserModal
        isOpen={newOpen}
        onClose={() => setNewOpen(false)}
        templates={templates}
        onCreated={() => handleChanged()}
      />

      <UserDrawer
        user={selectedUser}
        isOpen={!!selectedId && !!selectedUser}
        onClose={() => setSelectedId("")}
        templates={templates}
        catalog={catalog}
        onRefresh={refreshUsers}
        onDeleted={handleDeleted}
        onManageKeys={(user) => {
          setSelectedId("");
          setManageKeysId(user.id);
        }}
      />

      <AccountDrawer
        account={managedAccount}
        isOpen={!!manageKeysId && !!managedAccount}
        onClose={() => setManageKeysId("")}
        templates={templates}
        catalog={catalog}
        onRefresh={refreshAccountsForDrawer}
        onDeleted={(account) => {
          setManageKeysId("");
          setNotice(`Account "${account.name}" deleted. Its keys were deactivated.`);
          refreshUsers();
        }}
      />
    </div>
  );
}
