import { useCallback, useEffect, useState } from "react";

/** Load once, reload on demand; what is on screen stays while it reloads. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(() => load().then((d) => { setData(d); setError(""); }).catch((e) => setError((e as Error).message)), deps);
  useEffect(() => { void reload(); }, [reload]);
  return { data, setData, error, reload };
}
