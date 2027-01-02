import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PAGES } from "./App";
import { APP_NAV, PORTAL_NAV, findPages, itemsOf, locate, pageInfo, sectionFrom } from "./nav";
import { Menubar } from "./Shell";
import { iconNames } from "./ui/icons";

describe("admin menu", () => {
  it("groups each site's pages into modules, with Home and Approvals first", () => {
    expect(APP_NAV.map((g) => `${g.label}: ${g.items.map((i) => i.label).join(", ")}`)).toEqual([
      ": Home, Approvals",
      "Customers: Borrowers, KYC reviews, Complaints and cases, Data protection",
      "Marketplace: Performance, Products, Offers, Client information",
      "App: Countries, App settings, Common questions, KYC settings, App releases",
      "Access: Team, Keys and tokens",
      "Monitoring: Services, Incidents, API traffic, Audit log",
    ]);
    expect(PORTAL_NAV.map((g) => g.label)).toEqual(["", "Banks", "Platform", "Access", "Monitoring"]);
  });

  it("keeps every page reachable exactly once, with the same URL keys as before", () => {
    const app = itemsOf(APP_NAV).map((i) => i.key), portal = itemsOf(PORTAL_NAV).map((i) => i.key);
    expect(new Set(app).size).toBe(app.length);
    expect(new Set(portal).size).toBe(portal.length);
    expect([...app].sort()).toEqual(["approvals", "audit", "cases", "client-information", "clients", "credentials", "faqs", "home", "incidents", "kyc", "marketplace", "markets", "offers", "privacy", "products", "releases", "reviews", "services", "settings", "team", "traffic"]);
    expect([...portal].sort()).toEqual(["applications", "approvals", "audit", "commission", "compliance", "countries", "credentials", "home", "incidents", "institutions", "roles", "services", "team", "traffic"]);
  });

  it("has a page, an icon and a line of explanation for every entry", () => {
    for (const i of [...itemsOf(APP_NAV), ...itemsOf(PORTAL_NAV)]) {
      expect(PAGES[i.key], i.key).toBeTypeOf("function");
      expect(iconNames, i.icon).toContain(i.icon);
      expect(i.about.length, i.key).toBeGreaterThan(20);
      const tabs = (i.tabs ?? []).map((t) => t.key);
      expect(new Set(tabs).size, i.key).toBe(tabs.length);
    }
  });

  it("opens the page a bookmark names, and Home for anything else, including another site's page", () => {
    expect(sectionFrom("#traffic", APP_NAV)).toBe("traffic");
    expect(sectionFrom("", APP_NAV)).toBe("home");
    expect(sectionFrom("#institutions", APP_NAV)).toBe("home");
    expect(sectionFrom("#nonsense", PORTAL_NAV)).toBe("home");
    expect(sectionFrom("#incidents/new/deploy_auth", PORTAL_NAV)).toBe("incidents");
    expect(sectionFrom("compliance/documents", PORTAL_NAV)).toBe("compliance");
    expect(locate("compliance", PORTAL_NAV)).toEqual({ group: "Banks", label: "Compliance" });
  });

  it("a page on both sites takes the tabs of the site it is on", () => {
    expect(pageInfo("audit", "app")!.tabs!.map((t) => t.label)).toEqual(["Entries", "Health"]);
    expect(pageInfo("audit", "portal")!.tabs!.map((t) => t.label)).toEqual(["Banks", "This site", "Health"]);
  });

  it("marks the current page and lets each module fold", () => {
    const html = renderToStaticMarkup(<Menubar nav={APP_NAV} current="services" />);
    expect(html).toContain('aria-label="Admin sections"');
    expect(html.match(/class="menu-head"/g)).toHaveLength(5);
    expect(html).toContain('aria-controls="nav-monitoring"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/<a href="#services"[^>]*aria-current="page"/);
  });
});

describe("Find a page", () => {
  const top = (q: string, nav = PORTAL_NAV) => findPages(q, nav)[0];
  it("finds a page by its name, a tab by its own, and a page by what it is about", () => {
    expect(top("comm")).toMatchObject({ href: "#commission", label: "Commission" });
    expect(top("statement")).toMatchObject({ href: "#commission/statement", under: "Commission" });
    expect(top("waiver")).toMatchObject({ href: "#compliance" });
    expect(top("retention", APP_NAV)).toMatchObject({ href: "#privacy/retention" });
    expect(findPages("zzz", PORTAL_NAV)).toEqual([]);
  });
  it("lists every page when nothing is typed", () => {
    expect(findPages("", PORTAL_NAV)).toHaveLength(itemsOf(PORTAL_NAV).length);
  });
});
