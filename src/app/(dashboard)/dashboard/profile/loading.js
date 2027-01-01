"use client";

import { SettingsFrame } from "./SettingsNav";
import { SectionSkeleton } from "./settingsSections";

export default function Loading() {
  return (
    <SettingsFrame>
      <SectionSkeleton />
    </SettingsFrame>
  );
}
