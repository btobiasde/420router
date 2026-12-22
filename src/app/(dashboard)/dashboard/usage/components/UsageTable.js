"use client";

import { useState, useEffect, useCallback, useMemo, Fragment } from "react";
import PropTypes from "prop-types";
import Card from "@/shared/components/Card";
import EmptyState from "@/shared/components/EmptyState";
import Pagination from "@/shared/components/Pagination";
import { cn } from "@/shared/utils/cn";

const fmt = (n) => new Intl.NumberFormat().format(n || 0);
const fmtCost = (n) => `$${(n || 0).toFixed(2)}`;

function fmtTime(iso) {
  if (!iso) return "Never";
  const diffMins = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffMins < 1440) return `${Math.floor(diffMins / 60)}h ago`;
  return new Date(iso).toLocaleDateString();
}

function SortIcon({ field, currentSort, currentOrder }) {
  if (currentSort !== field) return <span className="ml-1 text-faint">↕</span>;
  return <span className="ml-1">{currentOrder === "asc" ? "↑" : "↓"}</span>;
}

SortIcon.propTypes = {
  field: PropTypes.string.isRequired,
  currentSort: PropTypes.string.isRequired,
  currentOrder: PropTypes.string.isRequired,
};

const valueCellClass = "px-4 py-2.5 text-right font-mono text-[12px]";

function ValueCells({ item, viewMode, isSummary = false }) {
  if (viewMode === "tokens") {
    return (
      <>
        <td className={cn(valueCellClass, "text-w-70")}>
          {isSummary && item.promptTokens === undefined ? "-" : fmt(item.promptTokens)}
        </td>
        <td className={cn(valueCellClass, "text-w-70")}>
          {item.cachedTokens ? fmt(item.cachedTokens) : "-"}
        </td>
        <td className={cn(valueCellClass, "text-w-70")}>
          {isSummary && item.completionTokens === undefined ? "-" : fmt(item.completionTokens)}
        </td>
        <td className={cn(valueCellClass, "text-w-90")}>
          {fmt(item.totalTokens)}
        </td>
      </>
    );
  }
  return (
    <>
      <td className={cn(valueCellClass, "text-w-70")}>
        {isSummary && item.inputCost === undefined ? "-" : fmtCost(item.inputCost)}
      </td>
      <td className={cn(valueCellClass, "text-w-70")}>
        {item.cachedCost ? fmtCost(item.cachedCost) : "-"}
      </td>
      <td className={cn(valueCellClass, "text-w-70")}>
        {isSummary && item.outputCost === undefined ? "-" : fmtCost(item.outputCost)}
      </td>
      <td className={cn(valueCellClass, "text-warning")}>
        {fmtCost(item.totalCost || item.cost)}
      </td>
    </>
  );
}

ValueCells.propTypes = {
  item: PropTypes.object.isRequired,
  viewMode: PropTypes.string.isRequired,
  isSummary: PropTypes.bool,
};

export default function UsageTable({
  title,
  columns,
  groupedData,
  tableType,
  sortBy,
  sortOrder,
  onToggleSort,
  viewMode,
  storageKey,
  renderDetailCells,
  renderSummaryCells,
  emptyMessage,
}) {
  const [expanded, setExpanded] = useState(new Set());
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) setExpanded(new Set(JSON.parse(saved)));
    } catch (e) {
      console.error(`Failed to load ${storageKey}:`, e);
    }
  }, [storageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify([...expanded]));
    } catch (e) {
      console.error(`Failed to save ${storageKey}:`, e);
    }
  }, [expanded, storageKey]);

  useEffect(() => {
    setPage(1);
  }, [groupedData, sortBy, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(groupedData.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => groupedData.slice((safePage - 1) * pageSize, safePage * pageSize),
    [groupedData, safePage, pageSize]
  );

  const toggleGroup = useCallback((groupKey) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(groupKey) ? next.delete(groupKey) : next.add(groupKey);
      return next;
    });
  }, []);

  const valueColumns = useMemo(() => {
    if (viewMode === "tokens") {
      return [
        { field: "promptTokens", label: "Input Tokens" },
        { field: "cachedTokens", label: "Cached" },
        { field: "completionTokens", label: "Output Tokens" },
        { field: "totalTokens", label: "Total Tokens" },
      ];
    }
    return [
      { field: "promptTokens", label: "Input Cost" },
      { field: "cachedCost", label: "Cached Cost" },
      { field: "completionTokens", label: "Output Cost" },
      { field: "cost", label: "Total Cost" },
    ];
  }, [viewMode]);

  const totalColSpan = columns.length + valueColumns.length;
  const headerClass = "cursor-pointer select-none hover:text-foreground transition-[background-color,border-color,color,opacity] duration-150 ease-terminal";
  const cellClass = "px-4 py-2.5";

  return (
    <Card title={title} padding="none" className="overflow-hidden">
      {groupedData.length === 0 ? (
        <div className="p-4">
          <EmptyState icon="table_rows" title="No data" description={emptyMessage} />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="ui-table min-w-[720px]">
              <thead>
                <tr>
                  {columns.map((col) => (
                    <th
                      key={col.field}
                      className={cn(headerClass, col.align === "right" && "text-right")}
                      onClick={() => onToggleSort(tableType, col.field)}
                    >
                      {col.label}{" "}
                      <SortIcon field={col.field} currentSort={sortBy} currentOrder={sortOrder} />
                    </th>
                  ))}
                  {valueColumns.map((col) => (
                    <th
                      key={col.field}
                      className={cn(headerClass, "text-right")}
                      onClick={() => onToggleSort(tableType, col.field)}
                    >
                      {col.label}{" "}
                      <SortIcon field={col.field} currentSort={sortBy} currentOrder={sortOrder} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((group) => (
                  <Fragment key={group.groupKey}>
                    <tr
                      className="group-summary cursor-pointer transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-2"
                      onClick={() => toggleGroup(group.groupKey)}
                    >
                      <td className={cellClass}>
                        <div className="flex items-center gap-2">
                          <span className={cn(
                            "material-symbols-outlined text-[16px] text-muted transition-transform",
                            expanded.has(group.groupKey) && "rotate-90"
                          )}>
                            chevron_right
                          </span>
                          <span className={cn("font-mono text-[12px] text-w-70", group.summary.pending > 0 && "text-foreground")}>
                            {group.groupKey}
                          </span>
                        </div>
                      </td>
                      {renderSummaryCells(group)}
                      <ValueCells item={group.summary} viewMode={viewMode} isSummary />
                    </tr>
                    {expanded.has(group.groupKey) && group.items.map((item) => (
                      <tr key={`detail-${item.key}`} className="group-detail bg-w-2">
                        {renderDetailCells(item)}
                        <ValueCells item={item} viewMode={viewMode} />
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={safePage}
            pageSize={pageSize}
            totalItems={groupedData.length}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
            className="border-t border-w-5 px-4"
          />
        </>
      )}
    </Card>
  );
}

UsageTable.propTypes = {
  title: PropTypes.string.isRequired,
  columns: PropTypes.arrayOf(PropTypes.shape({
    field: PropTypes.string.isRequired,
    label: PropTypes.string.isRequired,
    align: PropTypes.string,
  })).isRequired,
  groupedData: PropTypes.array.isRequired,
  tableType: PropTypes.string.isRequired,
  sortBy: PropTypes.string.isRequired,
  sortOrder: PropTypes.string.isRequired,
  onToggleSort: PropTypes.func.isRequired,
  viewMode: PropTypes.string.isRequired,
  storageKey: PropTypes.string.isRequired,
  renderDetailCells: PropTypes.func.isRequired,
  renderSummaryCells: PropTypes.func.isRequired,
  emptyMessage: PropTypes.string.isRequired,
};

export { fmt, fmtCost, fmtTime };
