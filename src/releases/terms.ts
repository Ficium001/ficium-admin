/** The words for a version policy, and what changing it does to people. */
import type { Platform, Request, Terms, Usage } from "./api";
import { blockedBy, compareVersions, isVersion } from "./versions";

export const NAME: Record<Platform, string> = { ios: "iPhone (App Store)", android: "Android (Google Play)" };
export const STORE: Record<Platform, string> = { ios: "App Store", android: "Google Play" };
export const people = (n: number) => `${n.toLocaleString("en-GB")} borrower${n === 1 ? "" : "s"}`;


/** What raising (or lowering) the minimum does to people, in one sentence. Null when the minimum does not move. */
export function impact(platform: Platform, from: string, to: string, usage: Usage | null): string | null {
  if (!isVersion(to) || compareVersions(to, from) === 0) return null;
  if (compareVersions(to, from) < 0) return `Versions from ${to} up will be allowed to run again.`;
  if (!usage) return `Everyone on a version older than ${to} will be blocked until they update. Usage numbers are unavailable, so how many is unknown.`;
  const { blocked, active } = blockedBy(to, platform, usage.versions);
  if (active === 0) return `Everyone on a version older than ${to} will be blocked until they update. No one has used this app in the last 30 days.`;
  return `This blocks ${people(blocked)} of the ${active.toLocaleString("en-GB")} active on ${STORE[platform]} in the last 30 days, until they update to ${to} or newer.`;
}

export const termsRows = (before: Terms, after: Terms) => [
  { field: "Latest version in the store", before: before.latest_version, after: after.latest_version },
  { field: "Minimum version allowed", before: before.min_version, after: after.min_version },
  { field: "Store link", before: before.store_url || "Not set", after: after.store_url || "Not set" },
];
/** Raising the minimum blocks people until they update. */
export const raises = (r: Pick<Request, "before" | "min_version">) => compareVersions(r.min_version, r.before.min_version) > 0;
