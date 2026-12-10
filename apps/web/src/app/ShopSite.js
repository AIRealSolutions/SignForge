import { shopContactLine } from "../lib/intake";
import { getSupabaseConfig } from "../lib/supabase/config";
import { brandStyle, logoUrl, telLink } from "../lib/shopSite";

/** Links within the shop's site: plain paths on its own address, ?shop=<slug> anywhere else. */
export function shopLinks(shop, viaSlug) {
  const suffix = viaSlug ? `?shop=${encodeURIComponent(shop.slug)}` : "";
  return { home: `/${suffix}`, start: `/start${suffix}`, section: (id) => `/${suffix}#${id}` };
}

/**
 * The frame of a shop's own website (signandscreen.com): its logo, menu, Call
 * and Start your project buttons on top, its details at the bottom, in the
 * shop's brand color. Used by the shop's home page and the Start your project form.
 */
export default function ShopSite({ shop, viaSlug, signedIn, current, children }) {
  const links = shopLinks(shop, viaSlug);
  const logo = logoUrl(getSupabaseConfig()?.url, shop.logo_path);
  const contact = shopContactLine(shop);
  return (
    <div className="shopSite" style={brandStyle(shop.brand_color)}>
      <header className="shopHeader">
        <a className="shopBrand" href={links.home}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img alt={shop.name} src={logo} /> : <span>{shop.name}</span>}
        </a>
        <nav aria-label={`${shop.name} menu`} className="shopNav">
          <a href={links.section("services")}>What we make</a>
          <a href={links.section("how")}>How it works</a>
          <a href={links.section("contact")}>Contact</a>
        </nav>
        <div className="shopHeaderActions">
          {shop.public_phone && <a className="button secondary compact" href={telLink(shop.public_phone)}>Call</a>}
          {current !== "start" && shop.intake_open && <a className="button primary compact" href={links.start}>Start your project</a>}
        </div>
      </header>

      {children}

      <footer className="shopFooter">
        <div>
          <strong>{shop.name}</strong>
          {shop.street_address && <span style={{ whiteSpace: "pre-line" }}>{shop.street_address}</span>}
          {contact && <span>{contact}</span>}
        </div>
        <div className="shopFooterLinks">
          <span>© {new Date().getFullYear()} {shop.name}</span>
          <a href={signedIn ? "/dashboard" : `/login?next=/dashboard${viaSlug ? `&shop=${encodeURIComponent(shop.slug)}` : ""}`}>{signedIn ? "Shop dashboard" : "Staff sign in"}</a>
          <span className="poweredBy">Powered by SignForge</span>
        </div>
      </footer>
    </div>
  );
}
