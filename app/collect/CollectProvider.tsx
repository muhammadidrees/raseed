"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { notifications } from "@mantine/notifications";
import type { CollectBackend, Session } from "@/lib/collect/backend";
import { HttpBackend } from "@/lib/collect/http-backend";
import { CollectError } from "@/lib/collect/ledger";
import { LocalBackend } from "@/lib/collect/local-backend";

/**
 * Picks the backend. The screens only ever see the `CollectBackend` contract.
 * - no `org`: LocalBackend, the public demo at /collect (data in this browser)
 * - `org`: HttpBackend for a real organization at /c/{org} (this app's
 *   /api/collect, or NEXT_PUBLIC_COLLECT_API_URL once the API moves to AWS)
 */
function createBackend(org?: string): CollectBackend {
  if (!org) return new LocalBackend();
  return new HttpBackend({
    apiUrl: process.env.NEXT_PUBLIC_COLLECT_API_URL ?? `${window.location.origin}/api/collect`,
    orgSlug: org,
    siteOrigin: window.location.origin,
  });
}

/** Where the two screens live: /collect + /collect/admin (demo), /c/{org} + /c/{org}/admin (real). */
export type CollectPaths = {
  collector: string;
  admin: string;
  /** Password + sign out (signed-in organizations only). */
  account?: string;
};

export function collectPaths(org?: string): CollectPaths {
  if (!org) return { collector: "/collect", admin: "/collect/admin" };
  const base = `/c/${encodeURIComponent(org)}`;
  return { collector: base, admin: `${base}/admin`, account: "/admin/account" };
}

type Ctx = {
  backend: CollectBackend;
  paths: CollectPaths;
  session: Session | null;
  /** Bumps after every change so screens reload. */
  version: number;
  refresh: () => void;
  /** Run a change; shows the backend's error message if it fails. */
  run: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
};

const CollectContext = createContext<Ctx | null>(null);

export function CollectProvider({ children, org }: { children: ReactNode; org?: string }) {
  const [backend, setBackend] = useState<CollectBackend | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => setBackend(createBackend(org)), [org]);
  useEffect(() => {
    if (!backend) return;
    backend
      .session()
      .then(setSession)
      .catch((e) =>
        notifications.show({ color: "red", title: "Couldn't load", message: e instanceof Error ? e.message : String(e) }),
      );
  }, [backend, version]);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>) => {
      try {
        const r = await fn();
        refresh();
        return r;
      } catch (e) {
        notifications.show({
          color: "red",
          title: e instanceof CollectError && e.code === "forbidden" ? "Not allowed" : "Couldn't do that",
          message: e instanceof Error ? e.message : String(e),
        });
        return undefined;
      }
    },
    [refresh],
  );

  const paths = useMemo(() => collectPaths(org), [org]);
  const value = useMemo(
    () => (backend ? { backend, paths, session, version, refresh, run } : null),
    [backend, paths, session, version, refresh, run],
  );
  if (!value) return null;
  return <CollectContext.Provider value={value}>{children}</CollectContext.Provider>;
}

export function useCollect(): Ctx {
  const c = useContext(CollectContext);
  if (!c) throw new Error("useCollect outside CollectProvider");
  return c;
}

/** Load data from the backend; reloads whenever anything changes. */
export function useLoad<T>(fn: (b: CollectBackend) => Promise<T>, deps: unknown[] = []): T | null {
  const { backend, version } = useCollect();
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    let alive = true;
    fn(backend)
      .then((d) => alive && setData(d))
      .catch((e) => {
        if (alive)
          notifications.show({ color: "red", title: "Couldn't load", message: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, version, ...deps]);
  return data;
}
