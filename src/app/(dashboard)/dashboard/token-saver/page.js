import { Suspense } from "react";
import { CardSkeleton } from "@/shared/components/Loading";
import TokenSaverClient from "./TokenSaverClient";

export default function TokenSaverPage() {
  return (
    <Suspense fallback={<CardSkeleton />}>
      <TokenSaverClient />
    </Suspense>
  );
}
