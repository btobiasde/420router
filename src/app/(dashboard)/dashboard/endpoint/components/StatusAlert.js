"use client";

const TONES = {
  success: "border-highlight-border bg-highlight-soft text-highlight",
  warning: "border-warning/30 bg-warning-soft text-warning",
  info: "border-w-10 bg-w-5 text-foreground",
  error: "border-danger/30 bg-danger-soft text-danger",
};

export default function StatusAlert({ status, className = "" }) {
  const renderMessage = (msg) => {
    const parts = msg.split(/(https?:\/\/[^\s]+)/g);
    return parts.map((part, i) =>
      /^https?:\/\//.test(part)
        ? <a key={i} href={part} target="_blank" rel="noreferrer" className="underline font-medium">{part}</a>
        : part
    );
  };
  const tone = TONES[status.type] || TONES.error;

  return (
    <div role="alert" className={`border px-3 py-2 text-[12px] ${tone} ${className}`}>
      {renderMessage(status.message)}
    </div>
  );
}
