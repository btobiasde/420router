"use client";

export default function SecurityWarning({ message, action }) {
  return (
    <div className="flex items-center gap-2 border border-warning/30 bg-warning-soft px-3 py-2 text-warning">
      <span className="material-symbols-outlined text-[16px] shrink-0">warning</span>
      <p className="text-[12px] flex-1">{message}</p>
      {action && (
        <a
          href={action.href}
          className="text-[12px] font-medium underline shrink-0 hover:opacity-80"
          onClick={action.href.startsWith("#") ? (e) => {
            e.preventDefault();
            document.getElementById(action.href.slice(1))?.scrollIntoView({ behavior: "smooth" });
          } : undefined}
        >
          {action.label}
        </a>
      )}
    </div>
  );
}
