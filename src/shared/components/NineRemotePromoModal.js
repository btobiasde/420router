"use client";

import Modal from "./Modal";

const FEATURES = [
  { icon: "terminal", label: "Terminal", desc: "Full shell access" },
  { icon: "cast", label: "Desktop", desc: "Screen sharing" },
  { icon: "folder_open", label: "Files", desc: "Browse & edit files" },
];

const BULLETS = [
  { icon: "qr_code_scanner", text: "Scan QR to connect instantly" },
  { icon: "wifi_off", text: "No port forwarding needed" },
  { icon: "devices", text: "Works on any device" },
];

const NINE_REMOTE_URL = "https://9remote.cc";

export default function NineRemotePromoModal({ isOpen, onClose }) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="9Remote" size="sm">
      <div className="flex flex-col gap-5 pb-2">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center border border-w-10 bg-surface-2 text-foreground">
            <span className="material-symbols-outlined text-[24px]">terminal</span>
          </div>
          <h2 className="font-mono text-[13px] font-medium uppercase tracking-[0.02em] text-foreground">9Remote</h2>
          <p className="max-w-[220px] text-[12px] leading-5 text-muted">
            Access your terminal, desktop &amp; files from anywhere
          </p>
        </div>

        <div className="flex w-full gap-px border border-w-10 bg-w-10">
          {FEATURES.map(({ icon, label, desc }) => (
            <div key={label} className="flex flex-1 flex-col items-center gap-1.5 bg-surface-2 px-1 py-3">
              <span className="material-symbols-outlined text-[20px] text-icon">{icon}</span>
              <p className="text-[12px] font-medium text-foreground">{label}</p>
              <p className="text-center text-[10px] leading-4 text-muted">{desc}</p>
            </div>
          ))}
        </div>

        <div className="flex w-full flex-col gap-2.5">
          {BULLETS.map(({ icon, text }) => (
            <div key={icon} className="flex items-center gap-2.5">
              <span className="material-symbols-outlined flex-shrink-0 text-[16px] text-icon">{icon}</span>
              <span className="text-[12px] text-muted">{text}</span>
            </div>
          ))}
        </div>

        <button
          onClick={() => window.open(NINE_REMOTE_URL, "_blank")}
          className="flex w-full items-center justify-center gap-2 bg-accent py-2.5 text-[13px] font-medium text-accent-foreground hover:bg-accent-strong transition-[background-color,border-color,color,opacity] duration-150 ease-terminal"
        >
          <span className="material-symbols-outlined text-[14px]">open_in_new</span>
          Get 9Remote
        </button>
      </div>
    </Modal>
  );
}
