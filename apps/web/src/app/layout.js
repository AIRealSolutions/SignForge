import "./globals.css";
import AccountMenu from "./AccountMenu";
import SiteChrome from "./SiteChrome";
import { isSupabaseConfigured } from "../lib/supabase/config";
import { isShopHomeRequest } from "../lib/supabase/publicShop";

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
  // A shop's home page has its own header (logo, menu, Start your project):
  // no SignForge staff menu there.
  const publicHome = isSupabaseConfigured() ? await isShopHomeRequest() : false;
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
