"use client";

import { useState, useEffect } from "react";
import { Button, Input, Spinner, BrandMark } from "@/shared/components/ui";
import { useRouter } from "next/navigation";
import { invalidateClientFetch } from "@/shared/services/clientFetchCache";

const FAIL = "Invalid credentials";

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [oidc, setOidc] = useState(false);
  const [saml, setSaml] = useState(false);
  const [discord, setDiscord] = useState(false);
  const [mustChange, setMustChange] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const router = useRouter();

  useEffect(() => {
    async function checkAuth() {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch("/api/auth/status", {
          signal: controller.signal,
          cache: "no-store",
        });
        clearTimeout(timeoutId);
        if (res.ok) {
          const data = await res.json();
          if (data.authenticated) {
            router.replace(data.role === "user" ? "/dashboard/account" : "/dashboard");
            router.refresh();
            return;
          }
          setOidc(data.oidc === true);
          setSaml(data.saml === true);
          setDiscord(data.discord === true);
        }
      } catch {
        /* stay on form */
      } finally {
        clearTimeout(timeoutId);
        setReady(true);
      }
    }
    checkAuth();
  }, [router]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (res.ok) {
        invalidateClientFetch();
        const data = await res.json().catch(() => ({}));
        if (data.mustChangePassword) {
          setMustChange(true);
          return;
        }
        router.replace(data.role === "user" ? "/dashboard/account" : "/dashboard");
        router.refresh();
        return;
      }
      setError(FAIL);
    } catch {
      setError(FAIL);
    } finally {
      setLoading(false);
    }
  };

  const handleSetNewPassword = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: password, newPassword }),
      });
      if (res.ok) {
        router.replace("/dashboard");
        router.refresh();
        return;
      }
      setError(FAIL);
    } catch {
      setError(FAIL);
    } finally {
      setLoading(false);
    }
  };

  if (!ready) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-bg">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-bg p-4">
      <div className="w-full max-w-[300px]">
        <div className="mb-8 flex items-center justify-center gap-2.5">
          <BrandMark className="size-6 text-foreground" />
          <span className="ui-display text-[20px] leading-7 tracking-[-0.025em] text-foreground">420router</span>
        </div>
        {mustChange ? (
          <form onSubmit={handleSetNewPassword} className="flex flex-col gap-3">
            <Input
              type="password"
              autoComplete="new-password"
              id="login-new-password"
              label="New password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              autoFocus
            />
            <p role="alert" className="min-h-[18px] text-[12px] leading-[18px] text-danger">{error}</p>
            <Button type="submit" variant="primary" className="w-full" loading={loading} disabled={!newPassword}>
              Continue
            </Button>
          </form>
        ) : (
          <div className="flex flex-col gap-3">
            {oidc ? (
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => { window.location.href = "/api/auth/oidc/start"; }}
              >
                Continue with SSO
              </Button>
            ) : null}
            {saml ? (
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => { window.location.href = "/api/auth/saml/start"; }}
              >
                Continue with SSO
              </Button>
            ) : null}
            {discord ? (
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => { window.location.href = "/api/auth/discord/start"; }}
              >
                Continue with Discord
              </Button>
            ) : null}
            <form onSubmit={handleLogin} className="flex flex-col gap-3">
              <Input
                type="text"
                autoComplete="username"
                id="login-username"
                label="Username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus={!oidc && !saml && !discord}
              />
              <Input
                type="password"
                autoComplete="current-password"
                id="login-password"
                label="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <p role="alert" className="min-h-[18px] text-[12px] leading-[18px] text-danger">{error}</p>
              <Button type="submit" variant="primary" className="w-full" loading={loading} disabled={!username || !password}>
                Sign in
              </Button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
