import { getShopContext } from "../../../lib/supabase/server";
import IntakeForm from "../../start/IntakeForm";
import { createStaffIntake } from "../actions";

export const metadata = { title: "New client · SignForge" };

/** Staff version of the onboarding form, for phone calls and walk-ins. */
export default async function NewClientPage() {
  const context = await getShopContext("/intake/new");
  return (
    <main className="intakeShell">
      <header className="intakeHeader">
        <p className="eyebrow"><a href="/intake">Inbox</a> · New client</p>
        <h1 className="pageTitle">New client</h1>
        <p className="pageIntro">Take down a phone call or walk-in. It goes into the inbox like a website request, so the receptionist can write the designer's brief from any logo or photo you add.</p>
      </header>
      {context
        ? <IntakeForm doneHref="/intake" shopName={context.membership.organization.name} staff submit={createStaffIntake} />
        : <p className="demoBanner">This needs Supabase. See <code>apps/web/.env.example</code>.</p>}
    </main>
  );
}
