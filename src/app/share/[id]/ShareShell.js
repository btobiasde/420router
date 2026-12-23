import PropTypes from "prop-types";
import { Skeleton } from "@/shared/components/ui";
import { Brand } from "./ShareHeader";

export default function ShareShell({ children }) {
  return (
    <div data-app-scroll className="dark h-[100dvh] overflow-y-auto bg-page text-foreground">
      <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 py-5 sm:px-8 sm:py-6">{children}</main>
    </div>
  );
}

ShareShell.propTypes = { children: PropTypes.node };

export function ShareSkeleton() {
  return (
    <ShareShell>
      <div className="flex h-8 items-center"><Brand /></div>
      <div className="flex flex-col gap-2" role="status" aria-busy="true" aria-label="Loading usage">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-5 w-64 max-w-full" />
      </div>
      <Skeleton className="h-[106px] w-full" />
      <Skeleton className="h-[340px] w-full" />
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-64 lg:col-span-2" />
        <Skeleton className="h-64" />
      </div>
    </ShareShell>
  );
}

export function InvalidLink() {
  return (
    <div className="dark flex h-[100dvh] items-center justify-center bg-page px-4 text-foreground">
      <div className="ui-empty flex w-full max-w-md flex-col items-center gap-2 px-8 py-10 text-center">
        <h1 className="text-[15px] font-medium">This link no longer works</h1>
        <p className="text-[13px] text-w-70">It is invalid, has expired or was revoked. Ask the person who sent it for a new one.</p>
      </div>
    </div>
  );
}
