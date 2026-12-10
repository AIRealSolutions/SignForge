import { notFound } from "next/navigation";
import { CUSTOMER_TYPES, FILE_KINDS, INTAKE_STATUSES } from "../../../lib/intake";
import { isUuid } from "../../../lib/quotes";
import { designAgentLink } from "../../../lib/receptionAgent";
import { EPS_TYPE } from "../../../lib/eps";
import { inspectEps } from "../../../lib/epsPreview";
import { INTAKE_UPDATE_MESSAGE, isMissingSchema } from "../../../lib/supabase/config";
import { getShopContext } from "../../../lib/supabase/server";
import { AddFiles, IntakeActions, WriteBriefButton } from "./IntakeControls";

export const metadata = { title: "Client request · SignForge" };
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PREVIEW_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const SOURCE_LABELS = { client: "they typed it", logo: "from the logo", old_sign: "from the old sign", photo: "from a photo", suggested: "suggested" };

function when(value) {
  return new Date(value).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function EpsDetails({ info, hasPreview }) {
  if (!info?.ok) return <small className="formError">This does not look like a real EPS file. Open it with care.</small>;
  return (
    <small className="epsDetails">
      {info.widthInches ? <span>{info.widthInches} × {info.heightInches} in</span> : null}
      {info.creator && <span>Made in {info.creator}</span>}
      {info.spotColors.length > 0 && <span>Spot colors: {info.spotColors.join(", ")}</span>}
      {info.processColors.length > 0 && <span>Process: {info.processColors.join(", ")}</span>}
      <span>{hasPreview ? "Preview is the small picture saved inside the EPS." : "No preview inside this EPS."}</span>
      <span>To edit or cut it: download it, open it in Illustrator, CorelDRAW or Inkscape, save it as SVG or PDF, and add that file here.</span>
    </small>
  );
}

function Brief({ brief, customerId }) {
  return (
    <dl className="briefList">
      <div><dt>Summary</dt><dd>{brief.summary}</dd></div>
      {brief.checks?.length > 0 && <div><dt>Check first</dt><dd>{brief.checks.map((line) => <p className="formError" key={line}>{line}</p>)}</dd></div>}
      {brief.sign_types?.length > 0 && <div><dt>Signs</dt><dd>{brief.sign_types.join(", ")}</dd></div>}
      {brief.wording?.length > 0 && <div><dt>Wording</dt><dd>{brief.wording.map((line, index) => <div key={index}>“{line}”</div>)}</dd></div>}
      {brief.colors?.length > 0 && (
        <div><dt>Colors</dt><dd className="chipRow">
          {brief.colors.map((color) => <span className="briefColor" key={`${color.hex}-${color.source}`}><i style={{ background: color.hex }} /> {color.name} {color.hex} <small>({SOURCE_LABELS[color.source] || color.source})</small></span>)}
        </dd></div>
      )}
      {brief.style && <div><dt>Style</dt><dd>{brief.style}</dd></div>}
      {brief.files?.length > 0 && <div><dt>Files</dt><dd>{brief.files.map((file) => <p key={file.file_name}><strong>{file.file_name}:</strong> {file.shows} {file.use}</p>)}</dd></div>}
      {brief.questions?.length > 0 && <div><dt>Ask the client</dt><dd><ul>{brief.questions.map((question) => <li key={question}>{question}</li>)}</ul></dd></div>}
      <div><dt>For the Design agent</dt><dd>{brief.design_request}</dd></div>
      <div className="heroActions"><a className="button primary" href={designAgentLink(brief, customerId)}>Send to the Design agent</a></div>
      <p className="formNote">Written by the AI receptionist {brief.written_at ? `on ${when(brief.written_at)}` : ""}. Check it against the files before you rely on it.</p>
    </dl>
  );
}

/** One client request: what they asked for, their files, the AI brief, and making them a customer. */
export default async function IntakeDetailPage({ params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const context = await getShopContext(`/intake/${id}`);
  if (!context) notFound();
  const { supabase } = context;

  const { data: intake, error } = await supabase
    .from("client_intakes")
    .select("*, intake_files(id, path, file_name, kind, content_type, size_bytes, created_at), customer:customers(id, name)")
    .eq("id", id)
    .maybeSingle();
  if (isMissingSchema(error)) return <main className="appShell"><p className="formError">{INTAKE_UPDATE_MESSAGE}</p></main>;
  if (error) throw new Error(`Could not load the request: ${error.message}`);
  if (!intake) notFound();

  const files = [...(intake.intake_files || [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
  let links = {};
  if (files.length) {
    const { data } = await supabase.storage.from("client-files").createSignedUrls(files.map((file) => file.path), 3600);
    links = Object.fromEntries((data || []).filter((row) => row.signedUrl).map((row) => [row.path, row.signedUrl]));
  }
  // EPS: read the file's own description and its embedded preview picture.
  const eps = Object.fromEntries(await Promise.all(files.filter((file) => file.content_type === EPS_TYPE).map(async (file) => {
    const { data: blob } = await supabase.storage.from("client-files").download(file.path);
    if (!blob) return [file.id, { info: { ok: false } }];
    const { info, png } = inspectEps(new Uint8Array(await blob.arrayBuffer()));
    return [file.id, { info, preview: png ? `data:image/png;base64,${png.toString("base64")}` : null }];
  })));
  const downloads = Object.fromEntries(await Promise.all(files.map(async (file) => {
    const { data } = await supabase.storage.from("client-files").createSignedUrl(file.path, 3600, { download: file.file_name });
    return [file.id, data?.signedUrl || null];
  })));
  const keyMissing = !process.env.ANTHROPIC_API_KEY;

  return (
    <main className="appShell">
      <section className="pageHeader">
        <div>
          <p className="eyebrow"><a href="/intake">Inbox</a> · {intake.source === "web" ? "From the website" : "Taken by staff"} · {when(intake.created_at)}</p>
          <h1 className="pageTitle">{intake.business_name}</h1>
          <p className="pageIntro">{[intake.contact_name, CUSTOMER_TYPES[intake.customer_type]].filter(Boolean).join(" · ")}</p>
        </div>
        <span className={`statusPill ${intake.status === "converted" ? "success" : intake.status === "new" ? "info" : ""}`}>{INTAKE_STATUSES[intake.status]}</span>
      </section>

      <section className="workspaceGrid">
        <div className="panel">
          <div className="panelHeader"><div><p className="eyebrow">Their request</p><h2>What they need</h2></div></div>
          <dl className="briefList">
            <div><dt>Contact</dt><dd>
              {intake.email && <div><a href={`mailto:${intake.email}`}>{intake.email}</a></div>}
              {intake.phone && <div><a href={`tel:${intake.phone.replace(/[^\d+]/g, "")}`}>{intake.phone}</a></div>}
            </dd></div>
            {intake.sign_types?.length > 0 && <div><dt>Sign types</dt><dd>{intake.sign_types.join(", ")}</dd></div>}
            <div><dt>Project</dt><dd style={{ whiteSpace: "pre-wrap" }}>{intake.project}</dd></div>
            {intake.needed_by && <div><dt>Needed by</dt><dd>{intake.needed_by}</dd></div>}
            {intake.budget && <div><dt>Budget</dt><dd>{intake.budget}</dd></div>}
            {intake.brand_colors?.length > 0 && <div><dt>Brand colors</dt><dd className="chipRow">{intake.brand_colors.map((color) => <span className="briefColor" key={color}><i style={{ background: color }} /> {color}</span>)}</dd></div>}
            {intake.heard_from && <div><dt>Heard about us</dt><dd>{intake.heard_from}</dd></div>}
          </dl>
        </div>

        <aside className="panel">
          <div className="panelHeader"><div><p className="eyebrow">Next step</p><h2>{intake.customer ? "Customer created" : "Make them a customer"}</h2></div></div>
          {intake.customer && <p className="formNote">Saved as <a href={`/customers?q=${encodeURIComponent(intake.customer.name)}`}>{intake.customer.name}</a> (lead).</p>}
          {!intake.customer && <p className="formNote">Creates a lead with their contact details, brand colors and request in the notes.</p>}
          <IntakeActions customerId={intake.customer?.id || null} intakeId={intake.id} status={intake.status} />
        </aside>

        <div className="panel widePanel">
          <div className="panelHeader"><div><p className="eyebrow">Logos and pictures</p><h2>Files ({files.length})</h2></div></div>
          {files.length ? (
            <ul className="intakeFiles">
              {files.map((file) => (
                <li key={file.id}>
                  {file.content_type === EPS_TYPE ? (
                    <a href={downloads[file.id] || "#"}>
                      {/* The EPS's own embedded preview (low resolution); the vectors are in the file. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {eps[file.id]?.preview ? <img alt={`Preview of ${file.file_name}`} src={eps[file.id].preview} /> : <span className="fileIcon">EPS</span>}
                    </a>
                  ) : (
                    <a href={links[file.path] || "#"} rel="noreferrer" target="_blank">
                      {/* Only raster pictures are previewed; SVG and PDF open in a new tab. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {PREVIEW_TYPES.includes(file.content_type) && links[file.path]
                        ? <img alt={file.file_name} src={links[file.path]} />
                        : <span className="fileIcon">{file.content_type === "application/pdf" ? "PDF" : file.content_type === "image/svg+xml" ? "SVG" : "FILE"}</span>}
                    </a>
                  )}
                  <strong className="fileName" title={file.file_name}>{file.file_name}</strong>
                  <small>{FILE_KINDS[file.kind]} · {Math.max(1, Math.round(file.size_bytes / 1024))} KB</small>
                  {file.content_type === EPS_TYPE && <EpsDetails info={eps[file.id]?.info} hasPreview={Boolean(eps[file.id]?.preview)} />}
                  {downloads[file.id] && <a className="linkButton" href={downloads[file.id]}>Download original</a>}
                </li>
              ))}
            </ul>
          ) : <p className="formNote">No files yet.</p>}
          <AddFiles existing={files.length} intakeId={intake.id} />
        </div>

        <div className="panel widePanel" id="brief">
          <div className="panelHeader">
            <div><p className="eyebrow">AI receptionist</p><h2>Designer's brief</h2></div>
          </div>
          {intake.ai_brief
            ? <Brief brief={intake.ai_brief} customerId={intake.customer?.id || null} />
            : <p className="formNote">The receptionist reads the request and looks at every logo and photo, then writes what the designer needs: wording, colors, style, and what to ask the client.</p>}
          {keyMissing && <p className="formNote">Switch on the AI team by adding ANTHROPIC_API_KEY in Vercel.</p>}
          <WriteBriefButton again={Boolean(intake.ai_brief)} enabled={!keyMissing} intakeId={intake.id} />
        </div>
      </section>
    </main>
  );
}
