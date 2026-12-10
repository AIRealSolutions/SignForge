import "./globals.css";
import AccountMenu from "./AccountMenu";
import SiteChrome from "./SiteChrome";
import { createSupabaseServerClient, getCurrentUser } from "../lib/supabase/server";
import { getPublicShop } from "../lib/supabase/publicShop";

export const metadata = {
  title: "SignForge",
  description: "Sign, apparel, and promotional production management",
};

const navigation = [
  ["Dashboard", "/dashboard"],
  ["Inbox", "/intake"],
  ["Customers", "/customers"],
  ["Quotes", "/quotes"],
  ["Products", "/products"],
  ["Orders", "/orders"],
  ["Design", "/design"],
  ["Team", "/agents"],
  ["Virtual Cutter", "/production/virtual-cutter"],
];

export default async function RootLayout({ children }) {
  // On a shop's web address the home page belongs to its clients: no staff
  // menu there unless a staff member is signed in.
  const shop = await getPublicShop(null);
  const publicHome = Boolean(shop) && !(await getCurrentUser(await createSupabaseServerClient()));
  return (
    <html lang="en">
      <body>
        <SiteChrome publicHome={publicHome}>
        <header className="siteHeader">
          <a className="brand" href="/">
            <span className="brandMark">SF</span>
            <span>SignForge</span>
          </a>
          <nav className="siteNav" aria-label="Main navigation">
            {navigation.map(([label, href]) => (
              <a href={href} key={label}>{label}</a>
            ))}
          </nav>
          <div className="headerActions">
            <AccountMenu />
            <a className="button primary compact" href="/quotes">New quote</a>
          </div>
        </header>
        </SiteChrome>
        {children}
      </body>
    </html>
  );
}
