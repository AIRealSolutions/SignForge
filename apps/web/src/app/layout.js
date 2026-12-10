import "./globals.css";
import AccountMenu from "./AccountMenu";
import SiteChrome from "./SiteChrome";

export const metadata = {
  title: "SignForge",
  description: "Sign, apparel, and promotional production management",
};

const navigation = [
  ["Dashboard", "/dashboard"],
  ["Customers", "/customers"],
  ["Quotes", "/quotes"],
  ["Products", "/products"],
  ["Orders", "/orders"],
  ["Design", "/design"],
  ["Team", "/agents"],
  ["Virtual Cutter", "/production/virtual-cutter"],
];

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <SiteChrome>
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
