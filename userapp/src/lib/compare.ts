"use client";
import { useCallback, useEffect, useState } from "react";

// The compare tray lives in this browser only: a convenience list of up to three listing ids.
const KEY = "rs_compare";
const EVENT = "rs-compare-change";
export const COMPARE_MAX = 3;

function read(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/.test(x)).slice(0, COMPARE_MAX) : [];
  } catch {
    return [];
  }
}

export function useCompare() {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    const sync = () => setIds(read());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const write = useCallback((next: string[]) => {
    localStorage.setItem(KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return {
    ids,
    has: (id: string) => ids.includes(id),
    full: ids.length >= COMPARE_MAX,
    add: (id: string) => { if (!ids.includes(id) && ids.length < COMPARE_MAX) write([...ids, id]); },
    remove: (id: string) => write(ids.filter((x) => x !== id)),
  };
}
