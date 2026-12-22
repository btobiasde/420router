"use client";

import { useEffect, useMemo, useState } from "react";
import { CardSkeleton, EmptyState, Input, PageHeader, SegmentedControl } from "@/shared/components/ui";
import { CLI_TOOLS } from "@/shared/constants/cliTools";
import ToolSummaryCard from "./components/ToolSummaryCard";

const EDITOR_TOOLS = new Set(["cursor", "windsurf", "zed", "copilot", "cline", "kilo", "roo", "continue"]);
const DESKTOP_TOOLS = new Set(["cowork"]);
const GROUP_ORDER = ["Terminal", "Editor", "Desktop"];

const groupFor = (toolId) => {
  if (EDITOR_TOOLS.has(toolId)) return "Editor";
  if (DESKTOP_TOOLS.has(toolId)) return "Desktop";
  return "Terminal";
};

const ALL_STATUSES_URL = "/api/cli-tools/all-statuses";

const GROUP_FILTERS = [
  { value: "all", label: "All" },
  { value: "Terminal", label: "Terminal" },
  { value: "Editor", label: "Editor" },
  { value: "Desktop", label: "Desktop" },
];

export default function CLIToolsPageClient({ machineId }) {
  const [loading, setLoading] = useState(true);
  const [toolStatuses, setToolStatuses] = useState({});
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("all");

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await fetch(ALL_STATUSES_URL);
        if (res.ok && mounted) setToolStatuses(await res.json());
      } catch (error) {
        console.log("Error fetching tool statuses:", error);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  const regularTools = useMemo(() => Object.entries(CLI_TOOLS), []);

  const groups = useMemo(() => {
    const query = search.trim().toLowerCase();
    const buckets = new Map(GROUP_ORDER.map((name) => [name, []]));
    for (const [toolId, tool] of regularTools) {
      const toolGroup = groupFor(toolId);
      if (group !== "all" && group !== toolGroup) continue;
      if (query) {
        const haystack = `${tool.name} ${tool.description || ""} ${toolId}`.toLowerCase();
        if (!haystack.includes(query)) continue;
      }
      buckets.get(toolGroup).push([toolId, tool]);
    }
    return GROUP_ORDER.map((name) => ({ name, tools: buckets.get(name) })).filter((entry) => entry.tools.length > 0);
  }, [regularTools, search, group]);

  const visibleCount = groups.reduce((sum, entry) => sum + entry.tools.length, 0);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title="CLI Tools"
        description="Connect coding agents and CLIs to this router with ready-made configs."
        count={loading ? undefined : visibleCount}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="w-full sm:w-64">
            <Input
              type="search"
              aria-label="Search CLI tools"
              placeholder="Search tools..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              icon="search"
            />
          </div>
          <SegmentedControl options={GROUP_FILTERS} value={group} onChange={setGroup} size="sm" />
        </div>
      </PageHeader>
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      ) : visibleCount === 0 ? (
        <EmptyState
          icon="search_off"
          title="No tools found"
          description="No CLI tool matches your search or group filter. Clear the search or pick another group."
          actionLabel="Clear filters"
          onAction={() => { setSearch(""); setGroup("all"); }}
        />
      ) : (
        <div className="flex flex-col gap-6">
          {groups.map((entry) => (
            <section key={entry.name} className="flex flex-col gap-px border border-w-10 bg-w-10">
              <div className="flex items-center justify-between gap-3 bg-surface px-4 py-2">
                <h2 className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-w-90">{entry.name}</h2>
                <span className="font-mono text-[11px] text-w-70">{entry.tools.length}</span>
              </div>
              <div className="grid grid-cols-1 gap-px bg-w-10 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {entry.tools.map(([toolId, tool]) => (
                  <ToolSummaryCard key={toolId} toolId={toolId} tool={tool} status={toolStatuses[toolId]} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
