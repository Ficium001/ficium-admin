import { useCallback, useEffect, useRef, useState } from "react";

/** Load once, reload on demand; what is on screen stays while it reloads. A slow answer never replaces a newer one. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const asked = useRef(0);
  const reload = useCallback(() => {
    const mine = ++asked.current;
    return load().then((d) => { if (mine === asked.current) { setData(d); setError(""); } })
      .catch((e) => { if (mine === asked.current) setError((e as Error).message); });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller says when to load again
  }, deps);
  useEffect(() => { void reload(); }, [reload]);
  return { data, setData, error, reload };
}
