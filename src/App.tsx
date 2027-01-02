import { useEffect, type ReactNode } from "react";
import ApplicationsPage from "./applications/ApplicationsPage";
import ApprovalsPage from "./approvals/ApprovalsPage";
import AuditPage from "./audit/AuditPage";
import Gate from "./auth/Gate";
import CasesPage from "./cases/CasesPage";
import ProductsPage from "./catalog/ProductsPage";
import ClientInformationPage from "./client-information/ClientInformationPage";
import ClientsPage from "./clients/ClientsPage";
import CommissionPage from "./commission/CommissionPage";
import CompliancePage from "./compliance/CompliancePage";
import CountriesPage from "./countries/CountriesPage";
import CredentialsPage from "./credentials/CredentialsPage";
import DataProtectionPage from "./data-protection/DataProtectionPage";
import FaqsPage from "./faqs/FaqsPage";
import HomePage from "./home/HomePage";
import IncidentsPage from "./incidents/IncidentsPage";
import InstitutionsPage from "./institutions/InstitutionsPage";
import KycPage from "./kyc/KycPage";
import ReviewsPage from "./kyc-reviews/ReviewsPage";
import MarketplacePage from "./marketplace/MarketplacePage";
import { navFor, pageInfo, sectionFrom } from "./nav";
import OffersPage from "./offers/OffersPage";
import ReleasesPage from "./releases/ReleasesPage";
import RolesPage from "./roles/RolesPage";
import MarketsPage from "./markets/MarketsPage";
import ServicesPage from "./services/ServicesPage";
import SettingsPage from "./settings/SettingsPage";
import Shell from "./Shell";
import { SITE, SITE_NAME } from "./site";
import TeamPage from "./team/TeamPage";
import ApiTrafficPage from "./traffic/ApiTrafficPage";
import { useParts } from "./ui/route";

/** One component per page key in src/nav.ts. Each site only reaches the pages in its own menu. */
export const PAGES: Record<string, () => ReactNode> = {
  home: HomePage, approvals: ApprovalsPage,
  applications: ApplicationsPage, institutions: InstitutionsPage, compliance: CompliancePage, commission: CommissionPage, countries: CountriesPage, markets: MarketsPage, roles: RolesPage,
  clients: ClientsPage, reviews: ReviewsPage, cases: CasesPage, privacy: DataProtectionPage,
  marketplace: MarketplacePage, products: ProductsPage, offers: OffersPage, "client-information": ClientInformationPage,
  settings: SettingsPage, faqs: FaqsPage, kyc: KycPage, releases: ReleasesPage,
  team: TeamPage, credentials: CredentialsPage, services: ServicesPage, incidents: IncidentsPage, traffic: ApiTrafficPage, audit: AuditPage,
};

const NAV = navFor(SITE);

export default function App() {
  return <Gate><Admin /></Gate>;
}

function Admin() {
  const current = sectionFrom(useParts().join("/"), NAV);
  useEffect(() => { document.title = `${pageInfo(current)?.label ?? "Home"} | ${SITE_NAME}`; }, [current]);
  const Current = PAGES[current] ?? HomePage;
  return <Shell nav={NAV} current={current}><Current key={current} /></Shell>;
}
