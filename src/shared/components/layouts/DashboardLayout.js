"use client";

import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { useNotificationStore } from "@/store/notificationStore";
import Sidebar from "../Sidebar";
import Header from "../Header";

function getToastStyle(type) {
  if (type === "success") {
    return {
      wrapper: "border-highlight-border bg-highlight-soft text-highlight",
      icon: "check_circle",
    };
  }
  if (type === "error") {
    return {
      wrapper: "border-danger/30 bg-danger-soft text-danger",
      icon: "error",
    };
  }
  if (type === "warning") {
    return {
      wrapper: "border-warning/30 bg-warning-soft text-warning",
      icon: "warning",
    };
  }
  return {
    wrapper: "border-w-10 bg-surface text-foreground",
    icon: "info",
  };
}

export default function DashboardLayout({ children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const pathname = usePathname();
  const notifications = useNotificationStore((state) => state.notifications);
  const removeNotification = useNotificationStore((state) => state.removeNotification);

  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const handleEscape = (event) => {
      if (event.key === "Escape") setSidebarOpen(false);
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [sidebarOpen]);

  return (
    <div className="app-shell relative flex h-dvh w-full min-h-0 overflow-hidden bg-ground">
      <span aria-hidden="true" className="crosshair z-40 hidden lg:block" style={{ top: 52, left: 228 }} />
      <div className="fixed top-4 right-4 z-[80] flex w-[min(92vw,360px)] flex-col gap-1.5">
        {notifications.map((n) => {
          const style = getToastStyle(n.type);
          return (
            <div
              key={n.id}
              className={`border px-3 py-2 shadow-[var(--shadow-popup)] ${style.wrapper}`}
            >
              <div className="flex items-start gap-2">
                <span className="material-symbols-outlined text-[16px] leading-5">{style.icon}</span>
                <div className="min-w-0 flex-1">
                  {n.title ? <p className="text-[12px] font-medium mb-0.5">{n.title}</p> : null}
                  <p className="text-[12px] whitespace-pre-wrap break-words">{n.message}</p>
                </div>
                {n.dismissible ? (
                  <button
                    type="button"
                    onClick={() => removeNotification(n.id)}
                    className="text-current/70 hover:text-current"
                    aria-label="Dismiss notification"
                  >
                    <span className="material-symbols-outlined text-[14px]">close</span>
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {sidebarOpen && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <div className="hidden lg:flex h-full shrink-0">
        <Sidebar />
      </div>

      <div
        inert={!sidebarOpen}
        className={`fixed left-0 top-0 z-50 h-dvh w-[232px] max-w-[85vw] transform lg:hidden transition-transform duration-200 ease-out ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full pointer-events-none"
        }`}
      >
        <Sidebar onClose={() => setSidebarOpen(false)} />
      </div>

      <main className="relative flex flex-col flex-1 h-full min-w-0 min-h-0 overflow-hidden bg-ground">
        <Header key={pathname} onMenuClick={() => setSidebarOpen(true)} />
        <div
          data-app-scroll
          className="app-scroll-region flex-1 min-h-0 overflow-y-auto custom-scrollbar overscroll-contain p-4 lg:px-8 lg:pb-12 lg:pt-7"
        >
          <div key={pathname} className="page-enter flex w-full min-w-0 flex-col gap-4">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
