"use client";

import { useCallback, useEffect, useState } from "react";
import { exampleState, type CollectState } from "@/lib/collection";

/**
 * PROTOTYPE storage: the whole building lives in this browser's localStorage.
 * A real version must store this on the server (Supabase) — a collector's
 * records can't disappear when a phone is reset.
 */
const KEY = "raseed.collect.v2";

export function useCollectStore() {
  const [state, setState] = useState<CollectState | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        setState(JSON.parse(raw) as CollectState);
        return;
      }
    } catch {
      /* fall through to example */
    }
    const fresh = exampleState();
    localStorage.setItem(KEY, JSON.stringify(fresh));
    setState(fresh);
  }, []);

  const update = useCallback((next: CollectState) => {
    localStorage.setItem(KEY, JSON.stringify(next));
    setState(next);
  }, []);

  const reset = useCallback(() => {
    const fresh = exampleState();
    localStorage.setItem(KEY, JSON.stringify(fresh));
    setState(fresh);
  }, []);

  return { state, update, reset };
}
