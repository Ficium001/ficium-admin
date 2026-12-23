/**
 * How many requests wait for a second admin, shown next to Approvals in the menu. Set whenever
 * Home or Approvals reads the queues; never polled, because some reads are themselves audited.
 */
import { useSyncExternalStore } from "react";

let count = 0;
const listeners = new Set<() => void>();
export const setPendingCount = (n: number) => { if (n !== count) { count = n; listeners.forEach((f) => f()); } };
export const usePendingCount = () =>
  useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => count, () => 0);
