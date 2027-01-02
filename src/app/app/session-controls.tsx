"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth/client";

export function SessionControls({ isDemoMode }: { isDemoMode: boolean }) {
  const router = useRouter();
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSignOut() {
    setError(null);
    setStatus(null);
    setPending(true);
    try {
      await authClient.signOut();
      router.push("/login");
      router.refresh();
    } catch {
      setError("Unable to sign out.");
    } finally {
      setPending(false);
    }
  }

  async function handleResetDemo() {
    setError(null);
    setStatus(null);
    setPending(true);
    try {
      const response = await fetch("/api/demo/reset", {
        method: "POST",
        credentials: "same-origin",
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        slug?: string;
      };
      if (!response.ok) {
        setError(body.error || "Demo reset rejected.");
        return;
      }
      setStatus(`Demo tenant "${body.slug ?? "demo"}" reset cleanly.`);
      router.refresh();
    } catch {
      setError("Unable to reach demo reset endpoint.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-3">
      {error ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}
      {status ? (
        <p className="rounded-md border border-success/35 bg-success-soft px-3 py-2 text-xs text-success-foreground">
          {status}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={pending}
          onClick={handleSignOut}
          className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface px-4 text-sm font-semibold text-foreground disabled:opacity-60"
        >
          Sign out
        </button>
        {isDemoMode ? (
          <button
            type="button"
            disabled={pending}
            onClick={handleResetDemo}
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-warning-border bg-warning px-4 text-sm font-semibold text-warning-foreground disabled:opacity-60"
          >
            Reset Demo Data
          </button>
        ) : null}
      </div>
    </div>
  );
}
