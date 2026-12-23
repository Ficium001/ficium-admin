/**
 * Where we are, from the address: "#commission/statement" is the page "commission", tab
 * "statement"; "#institutions/<id>/products" is one bank. Hash addresses, so bookmarks and the
 * links in emails keep working.
 */
import { useSyncExternalStore } from "react";

const subscribe = (fn: () => void) => { window.addEventListener("hashchange", fn); return () => window.removeEventListener("hashchange", fn); };
const partsOf = (hash: string) => hash.replace(/^#/, "").split("/").map((p) => { try { return decodeURIComponent(p); } catch { return p; } });

/** The parts of the address after "#". Empty on the server (tests render without a browser). */
export function useParts(): string[] {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => "");
  return partsOf(hash);
}
export const go = (path: string) => { window.location.hash = path; };
