import { shopContactLine as contactLine } from "../../lib/intake";
import { getPublicShop } from "../../lib/supabase/publicShop";
import { submitIntake } from "./actions";
import IntakeForm from "./IntakeForm";
import ShopSite from "../ShopSite";
import { createSupabaseServerClient, getCurrentUser } from "../../lib/supabase/server";

export const dynamic = "force-dynamic";

export async function generateMetadata({ searchParams }) {
  const shop = await getPublicShop((await searchParams)?.shop);
  return { title: shop ? `Start your project · ${shop.name}` : "Start your project", robots: { index: Boolean(shop), follow: false } };
}

/** The public "Start your project" page: a new client tells the shop what they need and sends logos or photos. */
export default async function StartPage({ searchParams }) {
  const slug = (await searchParams)?.shop;
  const shop = await getPublicShop(slug);

  if (!shop) {
    return (
      <main className="intakeShell">
        <section className="panel">
          <h1>Start your project</h1>
          <p className="formNote">This page is for a sign shop's clients. Use the link the shop gave you, or visit the shop's website.</p>
        </section>
      </main>
    );
  }

  const homeHref = slug ? `/?shop=${encodeURIComponent(shop.slug)}` : "/";
  const signedIn = Boolean(await getCurrentUser(await createSupabaseServerClient()));
  return (
    <ShopSite current="start" shop={shop} signedIn={signedIn} viaSlug={Boolean(slug)}>
      <main className="intakeShell">
        <header className="intakeHeader">
          <p className="eyebrow">{shop.name}</p>
          <h1 className="pageTitle">Start your project</h1>
          <p className="pageIntro">Tell us what you need and send your logo or a photo of a sign you like. A real person reads every request and gets back to you with ideas and a price.</p>
        </header>
        {shop.intake_open
          ? <IntakeForm contactLine={contactLine(shop)} doneHref={homeHref} draftKey={`signforge-intake:${shop.slug}`} shopName={shop.name} submit={submitIntake.bind(null, shop.slug)} />
          : <section className="panel"><p className="formNote">We are not taking requests online right now. {contactLine(shop) || "Please contact the shop."}</p></section>}
      </main>
    </ShopSite>
  );
}
