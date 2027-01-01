"use client";

import { useSyncExternalStore } from "react";
import { peekJson } from "@/shared/services/clientFetchCache";

const subscribe = () => () => {};
const nothing = () => undefined;

export default function usePeekJson() {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  return hydrated ? peekJson : nothing;
}
