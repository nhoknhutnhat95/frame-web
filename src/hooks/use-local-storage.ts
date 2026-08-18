"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * localStorage-backed state that is SSR-safe and stays in sync across tabs.
 *
 * Implemented with `useSyncExternalStore` rather than an effect: the server
 * snapshot is always `null`, so the first client render matches the server, and
 * React adopts the stored value during hydration without a cascading render.
 */

const LOCAL_CHANGE_EVENT = "frame-review:local-storage";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(LOCAL_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(LOCAL_CHANGE_EVENT, onChange);
  };
}

export function readLocalStorage<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeLocalStorage(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    // `storage` only fires in *other* tabs, so notify this one explicitly.
    window.dispatchEvent(new Event(LOCAL_CHANGE_EVENT));
  } catch {
    // Quota exceeded or private mode: the in-memory value still updates.
  }
}

export function useLocalStorage<T>(
  key: string,
  initialValue: T,
): [T, (value: T | ((previous: T) => T)) => void] {
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null,
  );

  const value = useMemo<T>(() => {
    if (raw === null) return initialValue;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return initialValue;
    }
  }, [raw, initialValue]);

  const setValue = useCallback(
    (next: T | ((previous: T) => T)) => {
      const resolved = next instanceof Function ? next(readLocalStorage(key, initialValue)) : next;
      writeLocalStorage(key, resolved);
    },
    [key, initialValue],
  );

  return [value, setValue];
}
