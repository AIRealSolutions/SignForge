import { shopContactLine } from "../lib/intake";

const OFFERINGS = [
  ["Real estate signs", "Yard signs, riders, directionals and open house signs that match your brokerage."],
  ["Storefront and business signs", "Building signs, window lettering, A-frames and banners."],
  ["Vehicle graphics", "Lettering, decals and magnets for trucks, vans and cars."],
  ["Apparel and promo", "Shirts, hats and giveaways with your logo."],
];

const STEPS = [
  ["Tell us what you need", "A few questions and your logo or a photo. Two minutes."],
  ["See a proof", "Our designer sends a proof to approve on your phone."],
  ["We make it", "Printed, cut and finished in our shop, ready for pickup or install."],
];

/** The shop's own home page (signandscreen.com), shown when the site is opened on a shop's web address. */
export default function ShopLanding({ shop, startHref, signedIn }) {
  const contact = shopContactLine(shop);
  return (
    <main className="shopLanding">
      <section className="hero">
        <p className="eyebrow">{shop.name}</p>
        <h1>{shop.tagline || "Signs that get you noticed."}</h1>
        <p className="lede">Custom signs, banners, vehicle graphics and apparel, designed and made locally. Tell us what you need and we will send you ideas and a price.</p>
        <div className="heroActions">
          <a className="button primary" href={startHref}>Start your project</a>
          {shop.public_phone && <a className="button secondary" href={`tel:${shop.public_phone.replace(/[^\d+]/g, "")}`}>Call {shop.public_phone}</a>}
        </div>
      </section>

      <section className="modules">
        <div className="sectionHeading">
          <p className="eyebrow">What we make</p>
          <h2>Signs for every part of your business</h2>
        </div>
        <div className="grid">
          {OFFERINGS.map(([title, text]) => (
            <div className="card" key={title}><h3>{title}</h3><p>{text}</p></div>
          ))}
        </div>
      </section>

      <section className="modules shopSteps">
        <div className="sectionHeading">
          <p className="eyebrow">How it works</p>
          <h2>From idea to install</h2>
        </div>
        <ol className="grid">
          {STEPS.map(([title, text], index) => (
            <li className="card" key={title}><strong className="stepNumber">{index + 1}</strong><h3>{title}</h3><p>{text}</p></li>
          ))}
        </ol>
        <div className="heroActions"><a className="button primary" href={startHref}>Start your project</a></div>
      </section>

      <footer className="shopFooter">
        <span>© {new Date().getFullYear()} {shop.name}</span>
        {contact && <span>{contact}</span>}
        <a href={signedIn ? "/dashboard" : "/login?next=/dashboard"}>{signedIn ? "Shop dashboard" : "Staff sign in"}</a>
      </footer>
    </main>
  );
}
