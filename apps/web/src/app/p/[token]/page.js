import { notFound } from "next/navigation";
import { isUuid } from "../../../lib/quotes";
import { createSupabaseServerClient } from "../../../lib/supabase/server";
import ProofDecision from "./ProofDecision";

export const metadata = { title: "Proof · SignForge", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

function formatDate(value) {
  return value ? new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
}

export default async function ProofPage({ params }) {
  const { token } = await params;
  if (!isUuid(token)) notFound();
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return <main className="proofShell"><section className="panel"><h1>Proof unavailable</h1><p className="formNote">Proofs are not available right now. Please contact the shop.</p></section></main>;
  }
  const { data: proof, error } = await supabase.rpc("proof_for_customer", { p_token: token });
  if (error) {
    return <main className="proofShell"><section className="panel"><h1>Proof unavailable</h1><p className="formNote">The proof could not be loaded just now. Please try the link again in a few minutes, or contact the shop.</p></section></main>;
  }
  if (!proof) notFound();

  // Shown as an image: an SVG inside <img> cannot run scripts or load anything.
  const image = `data:image/svg+xml;base64,${Buffer.from(proof.svg || "", "utf8").toString("base64")}`;
  const open = proof.status === "pending" && !proof.superseded;

  return (
    <main className="proofShell">
      <header className="proofHeader">
        <div>
          <p className="eyebrow">{proof.shop_name} · Order {proof.order_number}</p>
          <h1 className="pageTitle">Proof for {proof.customer_name}</h1>
          <p className="pageIntro">Version {proof.version} · sent {formatDate(proof.created_at)}</p>
        </div>
        <span className={`statusPill ${proof.status === "approved" ? "success" : proof.status === "pending" ? "info" : ""}`}>
          {proof.superseded ? "Replaced by a newer proof" : { pending: "Waiting for your answer", approved: "Approved", changes_requested: "Changes requested" }[proof.status]}
        </span>
      </header>

      <section className="proofLayout">
        <figure className="proofFigure">
          <div className="proofImageWrap">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt={`Proof version ${proof.version}`} className="proofImage" src={image} />
            <span aria-hidden="true" className="proofWatermark">PROOF</span>
          </div>
          <figcaption>Colors on screen are close to, but not exactly, the vinyl colors. The watermark is not printed.</figcaption>
        </figure>

        <aside className="panel proofSide">
          {proof.superseded && <p className="formError">A newer proof has been sent for this order. Please use the most recent link from the shop.</p>}
          {proof.status === "approved" && <p className="formSuccess">Approved by {proof.decided_by} on {formatDate(proof.decided_at)}. The shop will start production.</p>}
          {proof.status === "changes_requested" && <>
            <p className="formNote">Changes requested by {proof.decided_by} on {formatDate(proof.decided_at)}:</p>
            <blockquote className="proofComment">{proof.comment}</blockquote>
          </>}
          {open && <>
            <h2>Please check carefully</h2>
            <ul className="proofChecklist">
              <li>Spelling of every word and name</li>
              <li>Phone numbers, websites and email addresses</li>
              <li>Colors and layout</li>
              <li>Sign size</li>
            </ul>
            <ProofDecision token={token} />
          </>}
        </aside>
      </section>
    </main>
  );
}
