"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Card, Input, Pagination } from "@/shared/components/ui";
import { formatCompact, formatInt, formatMs } from "@/shared/utils/format";
import { formatBytes } from "../../token-saver/components/hybridClsModel";

const DEFAULT_PAGE_SIZE = 10;

const STAT_COLUMNS = [
  { key: "requests", label: "Requests", format: formatInt },
  { key: "cls", label: "CLS-v2", format: formatInt },
  { key: "standard", label: "Standard", format: formatInt },
  { key: "hits", label: "Hits", format: formatInt },
  { key: "diffs", label: "Diffs", format: formatInt },
  { key: "spills", label: "Spills", format: formatInt },
  { key: "errors", label: "Errors", format: formatInt },
  { key: "contextTokens", label: "Context tok", format: formatCompact },
  { key: "queryTokens", label: "Query tok", format: formatCompact },
  { key: "avgPrefillMs", label: "Avg prefill", format: formatMs },
  { key: "avgQueryMs", label: "Avg query", format: formatMs },
  { key: "avgHippocampusTokens", label: "Avg hippocampus", format: formatInt },
  { key: "peakRegisterBytes", label: "Peak register", format: formatBytes },
  { key: "peakKvBytes", label: "Peak KV", format: formatBytes },
  { key: "peakSessions", label: "Peak sessions", format: formatInt },
];

function compare(a, b, key, direction) {
  const left = a[key];
  const right = b[key];
  if (left === null || left === undefined) return right === null || right === undefined ? 0 : 1;
  if (right === null || right === undefined) return -1;
  const order = typeof left === "string" ? left.localeCompare(right) : left - right;
  return direction === "asc" ? order : -order;
}

export default function HybridClsStatsTable({ title, rows, firstColumn, initialSort }) {
  const columns = [firstColumn, ...STAT_COLUMNS];
  const [sort, setSort] = useState({ key: initialSort, direction: "desc" });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const sorted = rows.filter((row) => {
    const value = row[firstColumn.key];
    return !query || `${value} ${firstColumn.format?.(value) || ""}`.toLowerCase().includes(query);
  }).sort((a, b) => compare(a, b, sort.key, sort.direction));
  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const visible = sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const toggleSort = (key) => {
    setSort((prev) => ({ key, direction: prev.key === key && prev.direction === "desc" ? "asc" : "desc" }));
    setPage(1);
  };

  return (
    <Card title={title} padding="none" className="min-w-0">
      {(rows.length > DEFAULT_PAGE_SIZE || search) && (
        <div className="p-3 sm:max-w-xs">
          <Input type="search" aria-label={`Search ${title}`} placeholder={`Search ${firstColumn.label.toLowerCase()}`}
            value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        </div>
      )}
      {!sorted.length && <p role="status" className="px-3 pb-3 text-[13px] text-muted">No matches. Try a different search.</p>}
      <div className="overflow-x-auto" hidden={!sorted.length} role="region" aria-label={`Hybrid CLS metrics, ${title.toLowerCase()}`} tabIndex={0}>
        <table className="ui-table min-w-[1400px]">
          <thead>
            <tr>
              {columns.map((column, index) => (
                <th
                  key={column.key}
                  scope="col"
                  className={index ? "text-right" : undefined}
                  aria-sort={sort.key === column.key ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
                >
                  <button
                    type="button"
                    onClick={() => toggleSort(column.key)}
                    className="whitespace-nowrap uppercase hover:text-foreground focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
                  >
                    {column.label}
                    {sort.key === column.key && <span aria-hidden="true">{sort.direction === "asc" ? " ↑" : " ↓"}</span>}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row[firstColumn.key]}>
                {columns.map((column, index) => (
                  <td
                    key={column.key}
                    className={index ? "whitespace-nowrap text-right font-mono tabular-nums" : "max-w-[260px] truncate font-mono"}
                    title={index ? undefined : String(row[column.key])}
                  >
                    {column.format ? column.format(row[column.key]) : row[column.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > DEFAULT_PAGE_SIZE && (
        <Pagination
          currentPage={currentPage}
          pageSize={pageSize}
          totalItems={sorted.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
          className="border-t border-w-5 px-4"
        />
      )}
    </Card>
  );
}

HybridClsStatsTable.propTypes = {
  title: PropTypes.string.isRequired,
  rows: PropTypes.arrayOf(PropTypes.object).isRequired,
  firstColumn: PropTypes.shape({ key: PropTypes.string, label: PropTypes.string, format: PropTypes.func }).isRequired,
  initialSort: PropTypes.string.isRequired,
};
