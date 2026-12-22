"use client";

import { Card } from "@/shared/components/ui";
import { formatDateTime } from "@/shared/utils/format";
import { PROVIDER_LABEL, formatRelative } from "./eventHelpers";

function resetText(account) {
  if (!account.weeklyResetAt) return account.readAt ? "No weekly reset reported" : "No reading yet";
  const passed = Date.parse(account.weeklyResetAt) <= Date.now();
  return `${passed ? "Was due" : "Resets"} ${formatDateTime(account.weeklyResetAt)} (${formatRelative(account.weeklyResetAt)})`;
}

export default function NextResets({ accounts }) {
  const active = accounts
    .filter((account) => !account.inactive)
    .sort((a, b) => (Date.parse(a.weeklyResetAt) || Infinity) - (Date.parse(b.weeklyResetAt) || Infinity));
  if (!active.length) return null;
  return (
    <Card title="Next resets" padding="none" className="min-w-0">
      <ul className="flex flex-col divide-y divide-w-5">
        {active.map((account) => {
          const used = typeof account.weeklyUsed === "number" ? Math.round(account.weeklyUsed) : null;
          return (
            <li key={account.connectionId} className="grid min-w-0 gap-x-4 gap-y-1 px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_96px_minmax(0,2fr)] sm:items-center">
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium text-foreground">{account.name}</span>
                <span className="block font-mono text-[11px] text-w-70">{PROVIDER_LABEL[account.provider]}</span>
              </span>
              <span className="flex flex-col gap-1">
                <span className="font-mono text-[12px] text-w-90">{used === null ? "-" : `${used}% used`}</span>
                <span aria-hidden="true" className="block h-0.5 w-full bg-w-5">
                  <span className="block h-full bg-foreground" style={{ width: `${Math.min(100, used || 0)}%` }} />
                </span>
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] text-w-90">{resetText(account)}</span>
                {account.tokens?.map((token) => (
                  <span key={`${token.label}-${token.expiresAt}`} className="block text-[12px] text-muted">
                    {token.left}x {token.label}{token.expiresAt ? `, expires ${formatDateTime(token.expiresAt)}` : ""}
                  </span>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
