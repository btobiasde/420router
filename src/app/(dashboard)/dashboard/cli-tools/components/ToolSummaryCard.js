"use client";

import Link from "next/link";
import Image from "next/image";
import { Badge, Card } from "@/shared/components/ui";

function getStatus(status) {
  if (status?.has9Router) return { label: "Connected", variant: "highlight" };
  return null;
}

export default function ToolSummaryCard({ toolId, tool, status }) {
  const s = getStatus(status);
  return (
    <Link href={`/dashboard/cli-tools/${toolId}`} className="block">
      <Card padding="md" className="h-full overflow-hidden hover:border-w-16 hover:bg-surface-2 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal cursor-pointer">
        <div className="flex items-start gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center">
            {tool.image ? (
              <Image src={tool.image} alt={tool.name} width={32} height={32} className="size-8 object-contain" sizes="32px" onError={(e) => { e.target.style.display = "none"; }} loading="lazy" decoding="async" />
            ) : tool.icon ? (
              <span className="material-symbols-outlined text-[24px] text-icon">{tool.icon}</span>
            ) : null}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate text-[13px] font-medium leading-5 text-foreground">{tool.name}</h3>
              <span className="material-symbols-outlined shrink-0 text-[16px] text-icon">chevron_right</span>
            </div>
            {tool.description && (
              <p className="mt-0.5 truncate text-xs leading-4 text-w-70">{tool.description}</p>
            )}
            {s && (
              <div className="mt-2">
                <Badge variant={s.variant} dot>{s.label}</Badge>
              </div>
            )}
          </div>
        </div>
      </Card>
    </Link>
  );
}
