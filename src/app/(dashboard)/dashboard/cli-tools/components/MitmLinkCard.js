"use client";

import Link from "next/link";
import { Card } from "@/shared/components/ui";
import Image from "next/image";

export default function MitmLinkCard({ tool }) {
  return (
    <Link href="/dashboard/mitm" className="block">
      <Card padding="sm" className="overflow-hidden hover:border-w-16/50 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal cursor-pointer">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="size-8 flex items-center justify-center shrink-0">
              <Image
                src={tool.image}
                alt={tool.name}
                width={32}
                height={32}
                className="size-8 object-contain "
                sizes="32px"
                onError={(e) => { e.target.style.display = "none"; }}
              loading="lazy"
              decoding="async"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="font-medium text-sm">{tool.name}</h3>
                <span className="px-1.5 py-0.5 text-[10px] font-medium bg-w-5 text-w-70 ">MITM</span>
              </div>
              <p className="text-xs text-w-70 truncate">{tool.description}</p>
            </div>
          </div>
          <span className="material-symbols-outlined text-w-70 text-[20px]">chevron_right</span>
        </div>
      </Card>
    </Link>
  );
}
