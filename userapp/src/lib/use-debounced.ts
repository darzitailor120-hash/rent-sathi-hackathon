"use client";
import { useEffect, useState } from "react";

/** The value once it has stopped changing for `ms`, so typing doesn't send a request per key. */
export function useDebounced<T>(value: T, ms = 350) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}
