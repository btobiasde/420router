export const SECTION_LOADERS = {
  general: () => import("./GeneralSection"),
  security: () => import("./SecuritySection"),
  routing: () => import("./RoutingSection"),
  network: () => import("./NetworkSection"),
  notifications: () => import("./NotificationsSection"),
  data: () => import("./DataSection"),
  about: () => import("../AboutSection"),
};

export function preloadSection(id) {
  const load = SECTION_LOADERS[id];
  if (!load) return;
  load().catch(() => {});
}
