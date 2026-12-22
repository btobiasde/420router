"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Button, Input, Modal } from "@/shared/components/ui";

export const WEB_LOGIN_PROVIDERS = new Set([
  "grok-web",
  "chatgpt-web",
  "gemini-web",
  "muse-web",
  "deepseek-web",
  "uc-web",
]);

const PROFILE_ICON_BY_NAME = {
  default: "person",
  grok: "bolt",
  work: "work",
  personal: "home",
};

function profileIcon(name) {
  const lower = String(name).toLowerCase();
  for (const [key, icon] of Object.entries(PROFILE_ICON_BY_NAME)) {
    if (lower.includes(key)) return icon;
  }
  return "folder_shared";
}

const STAGES = [
  { key: "opening", label: "Opening browser window", icon: "open_in_new" },
  { key: "waiting", label: "Waiting for you to log in", icon: "hourglass_top" },
  { key: "saving", label: "Saving connection", icon: "save" },
];

export default function WebLoginButton({ providerId, onConnected, size = "sm" }) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState("idle");
  const [message, setMessage] = useState("");
  const [profiles, setProfiles] = useState(["default"]);
  const [profile, setProfile] = useState("default");
  const [addingProfile, setAddingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const timerRef = useRef(null);
  const closeTimerRef = useRef(null);

  const stopPolling = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    stopPolling();
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
  }, [stopPolling]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch("/api/providers/web-login", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !Array.isArray(data.profiles)) return;
        const saved = typeof window !== "undefined" ? window.localStorage.getItem(`weblogin:profile:${providerId}`) : null;
        const list = data.profiles.includes("default") ? data.profiles : ["default", ...data.profiles];
        setProfiles(list);
        setProfile(saved && list.includes(saved) ? saved : "default");
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, providerId]);

  const pickProfile = useCallback((value) => {
    setProfile(value);
    if (typeof window !== "undefined") window.localStorage.setItem(`weblogin:profile:${providerId}`, value);
  }, [providerId]);

  const busy = phase === "opening" || phase === "waiting";

  const handleClose = useCallback(() => {
    if (busy) return;
    stopPolling();
    setOpen(false);
    setAddingProfile(false);
    setNewProfileName("");
    if (phase === "error") {
      setPhase("idle");
      setMessage("");
    }
  }, [busy, phase, stopPolling]);

  const poll = useCallback(() => {
    stopPolling();
    timerRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/providers/web-login?provider=${encodeURIComponent(providerId)}`, { cache: "no-store" });
        const data = await res.json();
        if (data.status === "success") {
          stopPolling();
          setPhase("success");
          setMessage(data.email ? `${"Signed in as"} ${data.email}` : "Connection saved");
          if (typeof onConnected === "function") onConnected();
          closeTimerRef.current = setTimeout(() => {
            setOpen(false);
            setMessage("");
          }, 1500);
        } else if (data.status === "error" || data.status === "timeout" || data.status === "cancelled") {
          stopPolling();
          setPhase("error");
          setMessage(data.error || "Login failed");
        } else {
          setPhase((prev) => (prev === "opening" ? "waiting" : prev));
        }
      } catch {
        return;
      }
    }, 2000);
  }, [providerId, onConnected, stopPolling]);

  const handleStart = useCallback(async () => {
    setPhase("opening");
    setMessage("");
    try {
      const res = await fetch("/api/providers/web-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: providerId, profile }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPhase("error");
        setMessage(data.error || "Failed to start login");
        return;
      }
      setPhase("waiting");
      setMessage("A browser window has opened - log in there, this page updates itself.");
      poll();
    } catch (error) {
      setPhase("error");
      setMessage(error?.message || "Failed to start login");
    }
  }, [providerId, profile, poll]);

  const handleCancel = useCallback(() => {
    fetch(`/api/providers/web-login?provider=${encodeURIComponent(providerId)}`, { method: "DELETE" }).catch(() => {});
    stopPolling();
    setPhase("idle");
    setMessage("");
  }, [providerId, stopPolling]);

  const confirmNewProfile = useCallback(() => {
    const cleaned = newProfileName.trim().replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 40);
    if (cleaned) {
      setProfiles((prev) => (prev.includes(cleaned) ? prev : [...prev, cleaned]));
      pickProfile(cleaned);
    }
    setAddingProfile(false);
    setNewProfileName("");
  }, [newProfileName, pickProfile]);

  const activeStage = phase === "opening" ? 0 : phase === "waiting" ? 1 : phase === "success" ? 2 : -1;

  return (
    <>
      <Button
        size={size}
        icon={phase === "success" ? "check_circle" : "language"}
        variant="secondary"
        onClick={() => {
          setPhase("idle");
          setMessage("");
          setOpen(true);
        }}
        title={"Open a browser window, log in by hand - the cookie is captured automatically"}
      >
        {phase === "success" ? "Connected" : "Login via Browser"}
      </Button>

      <Modal isOpen={open} onClose={handleClose} title={"Login via Browser"} size="sm">
        <div className="flex flex-col gap-4">
          <p className="text-[12px] text-muted">
            {
              "A Chrome window opens on a shared browser profile. Log in there - the session is captured automatically. One Google login in a profile makes every other provider a single \"Continue with Google\" click."
            }
          </p>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">
                {"Browser profile"}
              </span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                icon="add"
                onClick={() => { setAddingProfile(true); setNewProfileName(""); }}
                disabled={busy}
              >
                {"New profile"}
              </Button>
            </div>
            {addingProfile && (
              <div className="mb-2 flex items-end gap-2">
                <Input
                  className="flex-1"
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") confirmNewProfile();
                    if (e.key === "Escape") { setAddingProfile(false); setNewProfileName(""); }
                  }}
                  placeholder="work, personal..."
                  autoFocus
                />
                <Button size="md" variant="secondary" onClick={confirmNewProfile} disabled={!newProfileName.trim()}>
                  Add
                </Button>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              {profiles.map((name) => {
                const selected = name === profile;
                return (
                  <button
                    key={name}
                    type="button"
                    disabled={busy}
                    onClick={() => pickProfile(name)}
                    className={`flex items-center gap-2 border p-2 text-left text-[13px] transition-[background-color,border-color,color,opacity] duration-150 ease-terminal focus:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 disabled:opacity-50 ${
                      selected ? "border-w-24 bg-w-10 text-foreground" : "border-w-10 bg-well text-w-90 hover:border-w-16"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[18px] text-icon">{profileIcon(name)}</span>
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    {selected && (
                      <span className="material-symbols-outlined text-[16px] text-highlight">check_circle</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {phase !== "idle" && (
            <div className="border border-w-10 bg-well p-3">
              {phase === "success" ? (
                <div className="flex items-center gap-2 text-[13px] font-medium text-highlight">
                  <span className="material-symbols-outlined text-[18px]">check_circle</span>
                  <span>{message || "Connection saved"}</span>
                </div>
              ) : phase === "error" ? (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 text-[13px] font-medium text-warning">
                    <span className="material-symbols-outlined text-[18px]">error</span>
                    <span>{"Login failed"}</span>
                  </div>
                  {message && <p className="break-words pl-6 text-[12px] text-danger">{message}</p>}
                </div>
              ) : (
                <ol className="flex flex-col gap-2">
                  {STAGES.map((stage, index) => {
                    const done = index < activeStage;
                    const active = index === activeStage;
                    return (
                      <li
                        key={stage.key}
                        className={`flex items-center gap-2 text-[13px] ${
                          done ? "text-highlight" : active ? "text-foreground" : "text-muted opacity-50"
                        }`}
                      >
                        <span className={`material-symbols-outlined text-[18px] ${active ? "animate-pulse" : ""}`}>
                          {done ? "check_circle" : stage.icon}
                        </span>
                        {stage.label}
                      </li>
                    );
                  })}
                  {message && <li className="pl-6 text-[12px] text-muted">{message}</li>}
                </ol>
              )}
            </div>
          )}

          <div className="flex gap-2">
            {phase === "success" ? (
              <Button onClick={handleClose} fullWidth>{"Done"}</Button>
            ) : busy ? (
              <Button onClick={handleCancel} variant="ghost" fullWidth>{"Cancel"}</Button>
            ) : (
              <>
                <Button onClick={handleStart} fullWidth disabled={phase === "error" && !message}>
                  {"Open Browser & Login"}
                </Button>
                <Button onClick={handleClose} variant="ghost" fullWidth disabled={busy}>
                  {"Close"}
                </Button>
              </>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}

WebLoginButton.propTypes = {
  providerId: PropTypes.string.isRequired,
  onConnected: PropTypes.func,
  size: PropTypes.oneOf(["sm", "md", "lg"]),
};
