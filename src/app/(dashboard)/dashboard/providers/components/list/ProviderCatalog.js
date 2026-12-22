"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import PropTypes from "prop-types";
import { Badge, Button, EmptyState, Input, SegmentedControl } from "@/shared/components/ui";
import ProviderIcon from "@/shared/components/ProviderIcon";

const FIRST_PAGE = 24;
export const CATEGORIES = [
  { value: "all", label: "All" },
  { value: "oauth", label: "Subscription login" },
  { value: "apikey", label: "API key" },
  { value: "free", label: "Free" },
  { value: "cookie", label: "Web session" },
];
const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.value, c.label]));

export default function ProviderCatalog({ providers }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [showAll, setShowAll] = useState(false);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return providers.filter((p) => (category === "all" || p.category === category)
      && (!needle || p.name.toLowerCase().includes(needle) || p.id.toLowerCase().includes(needle)));
  }, [providers, query, category]);
  const visible = showAll || query.trim() ? matches : matches.slice(0, FIRST_PAGE);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <Input icon="search" aria-label="Search providers" placeholder="Search providers" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full md:w-72" />
        <SegmentedControl options={CATEGORIES} value={category} onChange={setCategory} className="max-w-full" />
      </div>
      {matches.length === 0 ? (
        <EmptyState
          icon="search_off"
          title="No provider found"
          description="Try another name. Any OpenAI or Anthropic compatible API can be added with Add custom."
          action={<Button variant="secondary" size="sm" onClick={() => { setQuery(""); setCategory("all"); }}>Clear search</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {visible.map((provider) => (
            <Link
              key={provider.id}
              href={`/dashboard/providers/${encodeURIComponent(provider.id)}`}
              className="flex min-w-0 items-center gap-2.5 bg-background px-3 py-2.5 transition-ui hover:bg-surface-2 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
            >
              <ProviderIcon providerId={provider.id} alt="" size={20} className="max-h-5 max-w-5 shrink-0" fallbackText={provider.name.slice(0, 2).toUpperCase()} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-foreground">{provider.name}</span>
                <span className="block truncate text-[11px] text-muted">{CATEGORY_LABEL[provider.category]}</span>
              </span>
              {provider.noAuth && <Badge variant="highlight">No key</Badge>}
            </Link>
          ))}
        </div>
      )}
      {visible.length < matches.length && (
        <Button variant="secondary" size="sm" className="self-center" onClick={() => setShowAll(true)}>Show all {matches.length} providers</Button>
      )}
    </div>
  );
}

ProviderCatalog.propTypes = { providers: PropTypes.array.isRequired };
