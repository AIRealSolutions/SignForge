import { SERVICES, STEPS, telLink } from "../lib/shopSite";
import ShopSite, { shopLinks } from "./ShopSite";

/** The shop's own home page (signandscreen.com), shown when the site is opened on a shop's web address or with ?shop=<slug>. */
export default function ShopLanding({ shop, viaSlug, signedIn }) {
  const links = shopLinks(shop, viaSlug);
  const details = [
    shop.street_address && ["Visit", shop.street_address],
    shop.hours && ["Hours", shop.hours],
    shop.public_phone && ["Call", shop.public_phone],
    shop.public_email && ["Email", shop.public_email],
    shop.service_area && ["We serve", shop.service_area],
  ].filter(Boolean);
  return (
    <ShopSite shop={shop} signedIn={signedIn} viaSlug={viaSlug}>
      <main className="shopLanding">
        <section className="hero shopHero">
          <p className="eyebrow">{shop.service_area ? `Signs and graphics · ${shop.service_area}` : `${shop.name} · Signs and graphics`}</p>
          <h1>{shop.tagline || "Signs that get you noticed."}</h1>
          <p className="lede">Custom signs, banners, vehicle graphics and apparel, designed and made locally. Tell us what you need and we will send you ideas and a price.</p>
          <div className="heroActions">
            {shop.intake_open && <a className="button primary" href={links.start}>Start your project</a>}
            {shop.public_phone && <a className="button secondary" href={telLink(shop.public_phone)}>Call {shop.public_phone}</a>}
          </div>
        </section>

        <section className="modules" id="services">
          <div className="sectionHeading">
            <p className="eyebrow">What we make</p>
            <h2>Signs for every part of your business</h2>
          </div>
          <div className="grid shopServices">
            {SERVICES.map(([title, text]) => (
              <div className="card" key={title}><h3>{title}</h3><p>{text}</p></div>
            ))}
          </div>
        </section>

        <section className="modules shopSteps" id="how">
          <div className="sectionHeading">
            <p className="eyebrow">How it works</p>
            <h2>From idea to install</h2>
          </div>
          <ol className="grid">
            {STEPS.map(([title, text], index) => (
              <li className="card" key={title}><strong className="stepNumber">{index + 1}</strong><h3>{title}</h3><p>{text}</p></li>
            ))}
          </ol>
        </section>

        <section className="modules shopAbout" id="contact">
          <div>
            <p className="eyebrow">About us</p>
            <h2>{shop.name}</h2>
            <p className="lede">{shop.about || "A local sign shop that designs, prints and installs signs for businesses, real estate agents, churches, schools and events."}</p>
            {shop.intake_open && <div className="heroActions"><a className="button primary" href={links.start}>Start your project</a></div>}
          </div>
          {details.length > 0 && (
            <dl className="card shopDetails">
              {details.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd style={{ whiteSpace: "pre-line" }}>
                    {label === "Call" ? <a href={telLink(value)}>{value}</a> : label === "Email" ? <a href={`mailto:${value}`}>{value}</a> : value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </main>
    </ShopSite>
  );
}
