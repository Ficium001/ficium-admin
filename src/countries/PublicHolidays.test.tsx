/** Public holidays: what the online source loaded, what Ficium checked, and correcting it. */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HolidayForm, holidayRows, problemWith, takeOnline } from "./PublicHolidays";

const days = { "2027-01-01": "New Year", "2027-09-05": "Ganesh Chaturthi", "2027-12-25": "Christmas" };
const mu = { id: "MU:2027", country: "MU", name: "Mauritius", year: 2027, days, source: "Cabinet", checked: true, online: null, online_at: null, updated_at: "", banks: 1 };
const live = { country: "MU", name: "Mauritius", currency: "MUR", status: "live" as const, apr_label: "", apr_note: "", apr_method: "nominal" as const, updated_at: "", live_offers: 0 };
const html = (over = {}) => { const list = { ...mu, ...over }; return renderToStaticMarkup(<HolidayForm r={{ id: list.id, country: "MU", name: "Mauritius", year: 2027, list }} onCancel={() => undefined} onDone={() => undefined} />); };

describe("public holidays", () => {
  it("shows a line for an open country with no list yet", () => {
    expect(holidayRows({ countries: [live, { ...live, country: "KE", status: "draft" }], holidays: [mu] }, 2027).map((r) => [r.id, !!r.list])).toEqual([["MU:2027", true], ["MU:2028", false]]);
  });
  it("says where the online source differs, and keeps our names when its dates are taken", () => {
    const online = { "2027-01-01": "New Year's Day", "2027-09-04": "Ganesh", "2027-12-25": "Christmas Day" };
    const h = html({ online });
    expect(h).toContain("Only online: Ganesh, Sat 4 September"); expect(h).toContain("Only here: Ganesh Chaturthi, Sun 5 September");
    expect(takeOnline(online, days)).toEqual({ "2027-01-01": "New Year", "2027-09-04": "Ganesh", "2027-12-25": "Christmas" });
  });
  it("offers to confirm a list nobody checked yet", () => {
    expect(html({ checked: false })).toContain("Confirm this list"); expect(html()).toContain("Send for approval");
  });
  it("says what is wrong with the lines", () => {
    const lines = Object.entries(days).map(([day, name]) => ({ day, name }));
    expect(problemWith(lines, 2027)).toBeNull();
    expect(problemWith([...lines, { day: "", name: "" }], 2027)).toBe("");
    expect(problemWith([...lines, { day: "2027-12-25", name: "x" }], 2027)).toContain("same date");
    expect(problemWith(lines, 2028)).toBe("New Year is not in 2028.");
    expect(problemWith(lines.slice(1), 2027)).toContain("at least 3");
  });
});
