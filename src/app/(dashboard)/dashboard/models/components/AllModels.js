"use client";

import { useMemo, useState } from "react";
import { Badge, Card, EmptyState, Input, Pagination, Select, Toggle } from "@/shared/components/ui";
import { formatInt } from "@/shared/utils/format";
import CopyId from "./CopyId";
import PinButton from "./PinButton";
import { formatContext, formatDate, formatPrice } from "./modelFormat";

const PAGE_SIZE = 25;

const COLUMNS = [
  { key: "name", label: "Name", value: (row) => row.name.toLowerCase() },
  { key: "provider", label: "Provider", value: (row) => row.providerName.toLowerCase() },
  { key: "context", label: "Context", numeric: true, value: (row) => row.context },
  { key: "price", label: "In / out 1M", numeric: true, value: (row) => row.price?.input ?? null },
  { key: "release", label: "Released", numeric: true, value: (row) => (row.releaseDate ? Date.parse(row.releaseDate) : null) },
  { key: "usage", label: "Requests 7d", numeric: true, value: (row) => row.requests7d },
];

function compare(a, b, dir) {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return (typeof a === "number" ? a - b : a.localeCompare(b)) * dir;
}

export default function AllModels({ models, showAll, onShowAll, loading, onTogglePin, saving }) {
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState("all");
  const [kind, setKind] = useState("all");
  const [sort, setSort] = useState({ key: "usage", dir: "desc" });
  const [page, setPage] = useState(1);

  const providers = useMemo(
    () => [...new Map(models.map((row) => [row.provider, row.providerName])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    [models]
  );
  const activeProvider = providers.some(([id]) => id === provider) ? provider : "all";

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const column = COLUMNS.find((c) => c.key === sort.key);
    const dir = sort.dir === "desc" ? -1 : 1;
    return models
      .filter((row) => (activeProvider === "all" || row.provider === activeProvider)
        && (kind === "all" || row.kind === kind)
        && (!needle || `${row.name} ${row.id} ${row.providerName}`.toLowerCase().includes(needle)))
      .sort((a, b) => compare(column.value(a), column.value(b), dir) || a.id.localeCompare(b.id));
  }, [models, query, activeProvider, kind, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const toggleSort = (column) => {
    setPage(1);
    setSort((current) => (current.key === column.key
      ? { key: column.key, dir: current.dir === "asc" ? "desc" : "asc" }
      : { key: column.key, dir: column.numeric ? "desc" : "asc" }));
  };

  return (
    <Card title="All models">
      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
        <div className="w-full lg:w-64">
          <Input
            type="search"
            icon="search"
            aria-label="Search models"
            placeholder="Search name, id or provider..."
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); }}
          />
        </div>
        <Select
          aria-label="Filter by provider"
          value={activeProvider}
          onChange={(e) => { setProvider(e.target.value); setPage(1); }}
          options={[{ value: "all", label: "All providers" }, ...providers.map(([id, name]) => ({ value: id, label: name }))]}
          className="w-full lg:w-56"
        />
        <Select
          aria-label="Filter by type"
          value={kind}
          onChange={(e) => { setKind(e.target.value); setPage(1); }}
          options={[{ value: "all", label: "All types" }, { value: "model", label: "Model" }, { value: "combo", label: "Combo" }]}
          className="w-full lg:w-40"
        />
        <Toggle size="sm" label="Show providers without account" checked={showAll} onChange={onShowAll} disabled={loading} className="lg:ml-auto" />
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon="search_off" title="No models found" description="Change the search or filters, or connect a provider account." />
      ) : (
        <>
          <div className="overflow-x-auto border border-w-10" aria-busy={loading}>
            <table className="ui-table min-w-[900px]">
              <thead>
                <tr>
                  {COLUMNS.map((column) => {
                    const active = sort.key === column.key;
                    return (
                      <th
                        key={column.key}
                        scope="col"
                        aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                        className={column.numeric ? "text-right" : undefined}
                      >
                        <button
                          type="button"
                          onClick={() => toggleSort(column)}
                          className={`inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-[0.02em] hover:text-foreground ${active ? "text-foreground" : "text-label"} ${column.numeric ? "flex-row-reverse" : ""}`}
                        >
                          {column.label}
                          <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
                            {active ? (sort.dir === "asc" ? "arrow_upward" : "arrow_downward") : "unfold_more"}
                          </span>
                        </button>
                      </th>
                    );
                  })}
                  <th scope="col" className="text-right">Pin</th>
                </tr>
              </thead>
              <tbody>
                {paged.map((row) => (
                  <tr key={row.id}>
                    <td className="w-[320px] max-w-[320px]">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-[13px] text-foreground" title={row.name}>{row.name}</span>
                        {row.kind === "combo" ? <Badge size="sm">Combo</Badge> : null}
                        {row.isNew ? <Badge variant="highlight" size="sm">New</Badge> : null}
                        {!row.connected ? <Badge variant="warning" size="sm">No account</Badge> : null}
                      </div>
                      <CopyId id={row.id} className="mt-1" />
                    </td>
                    <td className="whitespace-nowrap text-[13px] text-w-90">{row.providerName}</td>
                    <td className="text-right font-mono text-[12px] tabular-nums">{formatContext(row.context)}</td>
                    <td className="whitespace-nowrap text-right font-mono text-[12px] tabular-nums">{formatPrice(row.price)}</td>
                    <td className="whitespace-nowrap text-right font-mono text-[12px]">{formatDate(row.releaseDate)}</td>
                    <td className="text-right font-mono text-[12px] tabular-nums">{formatInt(row.requests7d)}</td>
                    <td className="text-right">
                      <PinButton entry={row} onTogglePin={onTogglePin} disabled={saving} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={safePage}
            pageSize={PAGE_SIZE}
            totalItems={filtered.length}
            onPageChange={(next) => setPage(Math.max(1, Math.min(totalPages, next)))}
            className="px-0 pb-0"
          />
        </>
      )}
    </Card>
  );
}
