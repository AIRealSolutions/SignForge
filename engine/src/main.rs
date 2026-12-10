use anyhow::{bail, Context, Result};
use chrono::Utc;
use clap::{Parser, Subcommand, ValueEnum};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{BufRead, Write},
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

mod cloud;
mod motion;
mod plotter;
mod roland;
mod states;

#[derive(Parser)]
#[command(name = "signforge-engine", version, about = "SignForge Linux production engine")]
struct Cli {
    #[command(subcommand)]
    command: Command,

    /// Data directory used for the SQLite database and cached production files.
    #[arg(long, global = true, default_value = ".signforge")]
    data_dir: PathBuf,
}

#[derive(Subcommand)]
enum Command {
    /// Show appliance, database, queue, and virtual-driver status.
    Status,
    /// Import or replace a production-job JSON document in the local database.
    Import { file: PathBuf },
    /// Validate a production job by ID or JSON file path.
    Validate { job: String },
    /// List locally imported jobs and durable states.
    Queue,
    /// Generate a machine-independent virtual motion summary.
    Simulate { job: String },
    /// Change a job state and record the transition in job history.
    SetState { job_id: String, state: JobState },
    /// Display the state-transition history for one job.
    History { job_id: String },
    /// Show a job's details, current state and motion-plan summary.
    Inspect { job: String },
    /// List the machine adapters this engine knows about.
    Machines,
    /// Operator confirmation: approve a ready job for cutting.
    Approve {
        job_id: String,
        /// Skip the interactive prompt (for scripted testing only).
        #[arg(long)]
        yes: bool,
    },
    /// Run an operator-approved job through a machine adapter.
    Run {
        job_id: String,
        /// Machine adapter: fake-plotter (log only) or roland-gs24 (moves the blade).
        #[arg(long, value_enum, default_value = "fake-plotter")]
        adapter: Adapter,
        /// Pause between motion steps, to make pause and cancel testable.
        #[arg(long, default_value_t = 0)]
        step_delay_ms: u64,
        #[command(flatten)]
        cutter: CutterArgs,
    },
    /// First physical cut on the GS-24: a 1 inch square, a triangle and an "L"
    /// on scrap vinyl. Checks size and that cuts are not mirror images.
    TestCut {
        #[command(flatten)]
        cutter: CutterArgs,
        /// Skip the "type CUT" prompt (for scripted testing only).
        #[arg(long)]
        yes: bool,
    },
    /// Link this cutter to SignForge on the internet. Paste the whole line
    /// from SignForge Settings, Cutters.
    Connect { url: String, publishable_key: String, cutter_key: String },
    /// Stop asking SignForge for jobs and forget the cutter key on this Pi.
    Disconnect,
    /// Fetch jobs sent to this cutter from the Design Studio, once.
    Pull,
    /// Keep checking SignForge for new jobs (Ctrl+C to stop).
    Watch {
        /// Seconds between checks.
        #[arg(long, default_value_t = 15)]
        every: u64,
    },
    /// Pause a running job. The run loop lifts the blade and waits.
    Pause { job_id: String },
    /// Resume a paused job.
    Resume { job_id: String },
    /// Cancel a job. A running job stops at its next step.
    Cancel { job_id: String },
}

#[derive(Clone, Copy, Debug, PartialEq, ValueEnum)]
enum Adapter {
    FakePlotter,
    RolandGs24,
}

#[derive(clap::Args, Clone, Debug)]
struct CutterArgs {
    /// The GS-24's USB device, or a file path to write the commands to instead
    /// of cutting (to inspect them first).
    #[arg(long, default_value = roland::DEFAULT_DEVICE)]
    device: PathBuf,
    /// Mirror along the roll. Use only if the test cut's "L" came out backwards.
    #[arg(long)]
    flip_feed: bool,
}

#[derive(Clone, Copy, Debug, ValueEnum)]
enum JobState {
    Imported,
    Validated,
    Queued,
    Ready,
    Simulating,
    OperatorApproved,
    Running,
    Paused,
    Completed,
    Failed,
    Canceled,
}

impl JobState {
    fn as_str(self) -> &'static str {
        match self {
            Self::Imported => "imported",
            Self::Validated => "validated",
            Self::Queued => "queued",
            Self::Ready => "ready",
            Self::Simulating => "simulating",
            Self::OperatorApproved => "operator_approved",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Canceled => "canceled",
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProductionJob {
    schema_version: String,
    job_id: String,
    approval: Approval,
    product: Product,
    artwork: Artwork,
    material: Material,
    production: Production,
    machine: Machine,
}

#[derive(Debug, Deserialize, Serialize)]
struct Approval { status: String }

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Product {
    product_type: String,
    name: String,
    width_inches: f64,
    height_inches: f64,
    quantity: u32,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Artwork {
    format: String,
    source: ArtworkSource,
    sha256: String,
    physical_width_inches: f64,
    physical_height_inches: f64,
    text_outlined: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ArtworkSource {
    kind: String,
    inline_svg: Option<String>,
    local_path: Option<String>,
    url: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Material {
    category: String,
    brand: String,
    series: String,
    color_name: String,
    roll_width_inches: f64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Production {
    copies: u32,
    mirror: bool,
    weed_border: bool,
    weed_border_margin_inches: f64,
    #[serde(default = "default_orientation")]
    orientation: String,
    #[serde(default)]
    spacing_inches: f64,
    operator_confirmation_required: bool,
}

fn default_orientation() -> String { "as_designed".into() }

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Machine {
    target_type: String,
    profile_id: String,
    settings: MachineSettings,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct MachineSettings {
    speed_cm_per_second: f64,
    force_grams: f64,
    blade_offset_mm: f64,
    passes: u32,
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    fs::create_dir_all(&cli.data_dir)?;
    let database_path = cli.data_dir.join("signforge.db");
    let mut connection = Connection::open(&database_path)
        .with_context(|| format!("Unable to open {}", database_path.display()))?;
    initialize_database(&connection)?;
    let data_dir = cli.data_dir.clone();

    match cli.command {
        Command::Status => status(&connection, &database_path),
        Command::Import { file } => import_job(&mut connection, &file),
        Command::Validate { job } => validate_command(&mut connection, &job),
        Command::Queue => list_queue(&connection),
        Command::Simulate { job } => simulate_command(&mut connection, &job),
        Command::Connect { url, publishable_key, cutter_key } => connect(&connection, &url, &publishable_key, &cutter_key),
        Command::Disconnect => {
            cloud::Cloud::forget(&connection)?;
            println!("Disconnected. This Pi no longer asks SignForge for jobs.");
            Ok(())
        }
        Command::Pull => {
            let link = cloud::Cloud::load(&connection)?.context(NOT_CONNECTED)?;
            let count = pull_jobs(&mut connection, &data_dir, &link)?;
            if count == 0 {
                println!("No new jobs.");
            }
            Ok(())
        }
        Command::Watch { every } => watch(&mut connection, &data_dir, every.max(5)),
        Command::SetState { job_id, state } => {
            change_state(&mut connection, &job_id, state.as_str(), "state changed by operator")
        }
        Command::History { job_id } => show_history(&connection, &job_id),
        Command::Inspect { job } => inspect(&connection, &job),
        Command::Machines => list_machines(&connection),
        Command::Approve { job_id, yes } => approve(&mut connection, &job_id, yes),
        Command::TestCut { cutter, yes } => test_cut(&cutter, yes),
        Command::Run { job_id, adapter, step_delay_ms, cutter } => {
            run_job(&mut connection, &data_dir, &job_id, step_delay_ms, adapter, &cutter)
        }
        Command::Pause { job_id } => change_state(&mut connection, &job_id, "paused", "paused by operator"),
        Command::Resume { job_id } => change_state(&mut connection, &job_id, "running", "resumed by operator"),
        Command::Cancel { job_id } => change_state(&mut connection, &job_id, "canceled", "canceled by operator"),
    }
}

fn initialize_database(connection: &Connection) -> Result<()> {
    connection.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA journal_mode = WAL;
         CREATE TABLE IF NOT EXISTS jobs (
             job_id TEXT PRIMARY KEY,
             state TEXT NOT NULL,
             product_name TEXT NOT NULL,
             customer_name TEXT,
             material_name TEXT NOT NULL,
             copies INTEGER NOT NULL,
             machine_target TEXT NOT NULL,
             job_json TEXT NOT NULL,
             imported_at TEXT NOT NULL,
             updated_at TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS job_history (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             job_id TEXT NOT NULL,
             from_state TEXT,
             to_state TEXT NOT NULL,
             note TEXT,
             created_at TEXT NOT NULL,
             FOREIGN KEY(job_id) REFERENCES jobs(job_id) ON DELETE CASCADE
         );
         CREATE INDEX IF NOT EXISTS idx_jobs_state ON jobs(state);
         CREATE INDEX IF NOT EXISTS idx_job_history_job_id ON job_history(job_id);
         CREATE TABLE IF NOT EXISTS machines (
             machine_id TEXT PRIMARY KEY,
             display_name TEXT NOT NULL,
             driver_type TEXT NOT NULL,
             status TEXT NOT NULL,
             updated_at TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS materials (
             material_id TEXT PRIMARY KEY,
             display_name TEXT NOT NULL,
             width_inches REAL NOT NULL,
             remaining_inches REAL,
             updated_at TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS settings (
             setting_key TEXT PRIMARY KEY,
             setting_value TEXT NOT NULL
         );"
    )?;

    connection.execute(
        "INSERT OR IGNORE INTO machines (machine_id, display_name, driver_type, status, updated_at)
         VALUES ('virtual-cutter', 'Virtual Cutter', 'virtual_cutter', 'ready', ?1)",
        params![now()],
    )?;
    connection.execute(
        "INSERT OR IGNORE INTO machines (machine_id, display_name, driver_type, status, updated_at)
         VALUES ('fake-plotter', 'Fake Plotter (command log)', 'fake_plotter', 'ready', ?1)",
        params![now()],
    )?;
    Ok(())
}

fn status(connection: &Connection, database_path: &Path) -> Result<()> {
    let total: i64 = connection.query_row("SELECT COUNT(*) FROM jobs", [], |row| row.get(0))?;
    let ready: i64 = connection.query_row(
        "SELECT COUNT(*) FROM jobs WHERE state IN ('validated','queued','ready','operator_approved')",
        [],
        |row| row.get(0),
    )?;
    let failed: i64 = connection.query_row("SELECT COUNT(*) FROM jobs WHERE state = 'failed'", [], |row| row.get(0))?;

    println!("SignForge Production Engine v{}", env!("CARGO_PKG_VERSION"));
    println!("Platform: {} / {}", std::env::consts::OS, std::env::consts::ARCH);
    println!("Database: {}", database_path.display());
    println!("SQLite journal mode: WAL");
    println!("Virtual cutter driver: READY");
    println!("Fake plotter adapter: READY (writes command logs only)");
    match cloud::Cloud::load(connection)? {
        Some(link) => println!("SignForge online: connected ({})", link.url),
        None => println!("SignForge online: not connected (see `connect`)"),
    }
    println!("Roland GS-24 adapter: available (`run --adapter roland-gs24`; first time, `test-cut`)");
    println!("Jobs: {total} total | {ready} ready | {failed} failed");
    Ok(())
}

fn import_job(connection: &mut Connection, file: &Path) -> Result<()> {
    let raw = fs::read_to_string(file).with_context(|| format!("Unable to read {}", file.display()))?;
    let job: ProductionJob = serde_json::from_str(&raw).context("Invalid production-job JSON")?;
    validate_job(&job)?;
    let normalized = serde_json::to_string_pretty(&job)?;
    let timestamp = now();
    let material_name = format!("{} {} {}", job.material.brand, job.material.series, job.material.color_name);

    let transaction = connection.transaction()?;
    let previous_state: Option<String> = transaction.query_row(
        "SELECT state FROM jobs WHERE job_id = ?1",
        params![job.job_id],
        |row| row.get(0),
    ).optional()?;
    if let Some(state) = previous_state.as_deref() {
        if !states::can_reimport(state) {
            bail!("{} is {state} and cannot be replaced by a re-import", job.job_id);
        }
    }

    transaction.execute(
        "INSERT INTO jobs (job_id, state, product_name, customer_name, material_name, copies, machine_target, job_json, imported_at, updated_at)
         VALUES (?1, 'imported', ?2, NULL, ?3, ?4, ?5, ?6, ?7, ?7)
         ON CONFLICT(job_id) DO UPDATE SET
            state = 'imported', product_name = excluded.product_name, material_name = excluded.material_name,
            copies = excluded.copies, machine_target = excluded.machine_target, job_json = excluded.job_json,
            updated_at = excluded.updated_at",
        params![job.job_id, job.product.name, material_name, job.production.copies, job.machine.target_type, normalized, timestamp],
    )?;
    transaction.execute(
        "INSERT INTO job_history (job_id, from_state, to_state, note, created_at) VALUES (?1, ?2, 'imported', ?3, ?4)",
        params![job.job_id, previous_state, "production job imported", timestamp],
    )?;
    transaction.commit()?;

    println!("Imported {}", job.job_id);
    println!("Product: {}", job.product.name);
    println!("Material: {}", material_name);
    println!("State: imported");
    println!("Next: signforge-engine validate {}", job.job_id);
    Ok(())
}

fn load_job(connection: &Connection, identifier: &str) -> Result<ProductionJob> {
    let direct = PathBuf::from(identifier);
    let raw = if direct.exists() {
        fs::read_to_string(&direct).with_context(|| format!("Unable to read {}", direct.display()))?
    } else {
        connection.query_row(
            "SELECT job_json FROM jobs WHERE job_id = ?1",
            params![identifier],
            |row| row.get::<_, String>(0),
        ).optional()?.with_context(|| format!("Job not found: {identifier}"))?
    };
    serde_json::from_str(&raw).context("Invalid production-job JSON")
}

fn ensure_job_exists(connection: &Connection, job_id: &str) -> Result<()> {
    let exists: Option<i64> = connection.query_row(
        "SELECT 1 FROM jobs WHERE job_id = ?1",
        params![job_id],
        |row| row.get(0),
    ).optional()?;
    if exists.is_none() { bail!("Job not found: {job_id}"); }
    Ok(())
}

fn update_state(connection: &mut Connection, job_id: &str, state: &str, note: &str) -> Result<()> {
    ensure_job_exists(connection, job_id)?;
    let transaction = connection.transaction()?;
    let previous_state: String = transaction.query_row(
        "SELECT state FROM jobs WHERE job_id = ?1",
        params![job_id],
        |row| row.get(0),
    )?;
    states::check_transition(&previous_state, state)?;
    let timestamp = now();
    transaction.execute(
        "UPDATE jobs SET state = ?2, updated_at = ?3 WHERE job_id = ?1",
        params![job_id, state, timestamp],
    )?;
    transaction.execute(
        "INSERT INTO job_history (job_id, from_state, to_state, note, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![job_id, previous_state, state, note, timestamp],
    )?;
    transaction.commit()?;
    Ok(())
}

fn validate_job(job: &ProductionJob) -> Result<()> {
    if job.schema_version != "0.1" { bail!("Unsupported schemaVersion: {}", job.schema_version); }
    if job.approval.status != "approved" { bail!("Artwork is not approved"); }
    if job.product.product_type != "vinyl_cut" { bail!("Only vinyl_cut jobs are supported"); }
    if job.artwork.format != "svg" { bail!("Only SVG artwork is supported"); }
    if !job.artwork.text_outlined { bail!("Text must be converted to outlines before production"); }
    if job.production.copies == 0 || job.product.quantity == 0 { bail!("Job quantity and copies must be greater than zero"); }
    if job.machine.target_type != "virtual_cutter" { bail!("Physical machine targets are disabled"); }
    let svg = verify_artwork(job)?;
    motion_plan(job, &svg)?;
    Ok(())
}

fn motion_plan(job: &ProductionJob, svg: &str) -> Result<motion::MotionPlan> {
    let options = motion::PlanOptions {
        artwork_width_in: job.artwork.physical_width_inches,
        artwork_height_in: job.artwork.physical_height_inches,
        roll_width_in: job.material.roll_width_inches,
        copies: job.production.copies.max(job.product.quantity),
        spacing_in: job.production.spacing_inches,
        mirror: job.production.mirror,
        orientation: motion::Orientation::parse(&job.production.orientation)?,
        weed_border: job.production.weed_border,
        weed_margin_in: job.production.weed_border_margin_inches,
        passes: job.machine.settings.passes,
        speed_cm_per_s: job.machine.settings.speed_cm_per_second,
    };
    motion::plan(svg, &options)
}

/// Reads the artwork exactly as it will be cut. Only offline sources are allowed.
fn read_artwork(job: &ProductionJob) -> Result<String> {
    match job.artwork.source.kind.as_str() {
        "inline" => Ok(job.artwork.source.inline_svg.as_deref().context("inlineSvg is missing")?.to_string()),
        "local_path" | "local" => {
            let path = job.artwork.source.local_path.as_deref().context("localPath is missing")?;
            fs::read_to_string(path).with_context(|| format!("Unable to read artwork: {path}"))
        }
        other => bail!("Artwork source kind '{other}' is not available offline"),
    }
}

fn artwork_digest(svg: &str) -> String {
    format!("{:x}", Sha256::digest(svg.as_bytes()))
}

/// Rejects the job unless the artwork matches the SHA-256 recorded at approval.
fn verify_artwork(job: &ProductionJob) -> Result<String> {
    let svg = read_artwork(job)?;
    let actual = artwork_digest(&svg);
    let expected = job.artwork.sha256.trim().to_ascii_lowercase();
    if actual != expected {
        bail!("Artwork checksum mismatch: job declares {expected}, artwork is {actual}. The artwork changed after approval.");
    }
    Ok(svg)
}

fn print_validation(job: &ProductionJob) {
    println!("Validation passed: {}", job.job_id);
    println!("Approved artwork: YES");
    println!("SVG format: YES");
    println!("Text outlined: YES");
    println!("Artwork checksum: VERIFIED");
    println!("Fits {:.2}-inch roll: YES (orientation: {})", job.material.roll_width_inches, job.production.orientation);
    println!("Operator confirmation required: {}", job.production.operator_confirmation_required);
    println!("State: validated");
    println!("Physical output: BLOCKED");
}

fn list_queue(connection: &Connection) -> Result<()> {
    let mut statement = connection.prepare(
        "SELECT job_id, product_name, copies, state, material_name, updated_at
         FROM jobs
         WHERE state NOT IN ('completed','canceled')
         ORDER BY CASE state
             WHEN 'running' THEN 1 WHEN 'operator_approved' THEN 2 WHEN 'ready' THEN 3
             WHEN 'queued' THEN 4 WHEN 'validated' THEN 5 WHEN 'imported' THEN 6 ELSE 7 END,
             updated_at ASC"
    )?;
    let rows = statement.query_map([], |row| Ok((
        row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, i64>(2)?,
        row.get::<_, String>(3)?, row.get::<_, String>(4)?, row.get::<_, String>(5)?,
    )))?;

    let jobs: Vec<_> = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    if jobs.is_empty() {
        println!("Queue is empty");
        return Ok(());
    }

    println!("LOCAL PRODUCTION QUEUE");
    for (index, (id, product, copies, state, material, updated)) in jobs.iter().enumerate() {
        println!("{}. {} | {} | {} copies | {} | {} | {}", index + 1, id, product, copies, state, material, updated);
    }
    Ok(())
}

fn show_history(connection: &Connection, job_id: &str) -> Result<()> {
    ensure_job_exists(connection, job_id)?;
    let mut statement = connection.prepare(
        "SELECT from_state, to_state, note, created_at FROM job_history WHERE job_id = ?1 ORDER BY id ASC"
    )?;
    let rows = statement.query_map(params![job_id], |row| Ok((
        row.get::<_, Option<String>>(0)?, row.get::<_, String>(1)?,
        row.get::<_, Option<String>>(2)?, row.get::<_, String>(3)?,
    )))?;

    println!("JOB HISTORY: {job_id}");
    for row in rows {
        let (from, to, note, created) = row?;
        println!("{} | {} -> {} | {}", created, from.unwrap_or_else(|| "none".into()), to, note.unwrap_or_default());
    }
    Ok(())
}

fn simulate(job: &ProductionJob) -> Result<()> {
    let svg = verify_artwork(job)?;
    let digest = artwork_digest(&svg);
    let plan = motion_plan(job, &svg)?;

    println!("VIRTUAL CUTTER PLAN");
    println!("Job: {}", job.job_id);
    println!("SVG digest: {digest}");
    print_plan(job, &plan);
    println!("Driver: virtual_cutter");
    println!("No USB or physical machine commands were generated.");
    Ok(())
}

fn print_plan(job: &ProductionJob, plan: &motion::MotionPlan) {
    let inches = |mm: f64| mm / motion::MM_PER_INCH;
    println!("Copies: {} | Passes: {}", job.production.copies.max(job.product.quantity), job.machine.settings.passes.max(1));
    println!("Mirror: {} | Rotated 90°: {}", job.production.mirror, plan.rotated);
    println!("Weed border: {} ({:.2} in)", job.production.weed_border, job.production.weed_border_margin_inches);
    println!("Cut paths: {} | Blade lifts: {}", plan.paths.len(), plan.blade_lifts);
    println!("Cut distance: {:.1} in | Travel distance: {:.1} in", inches(plan.cut_mm), inches(plan.travel_mm));
    println!("Material length: {:.2} in", inches(plan.material_length_mm));
    println!("Estimated run time: {:.0}m {:02.0}s", (plan.estimated_seconds / 60.0).floor(), plan.estimated_seconds % 60.0);
    for warning in &plan.warnings {
        println!("WARNING: {warning}");
    }
}

fn current_state(connection: &Connection, job_id: &str) -> Result<String> {
    connection
        .query_row("SELECT state FROM jobs WHERE job_id = ?1", params![job_id], |row| row.get(0))
        .optional()?
        .with_context(|| format!("Job not found: {job_id}"))
}

fn change_state(connection: &mut Connection, job_id: &str, state: &str, note: &str) -> Result<()> {
    let from = current_state(connection, job_id)?;
    update_state(connection, job_id, state, note)?;
    println!("{job_id}: {from} -> {state}");
    Ok(())
}

fn inspect(connection: &Connection, identifier: &str) -> Result<()> {
    let job = load_job(connection, identifier)?;
    let state = current_state(connection, &job.job_id).unwrap_or_else(|_| "not imported".into());
    println!("JOB {}", job.job_id);
    println!("State: {state}");
    println!("Product: {} ({:.2} × {:.2} in, qty {})", job.product.name, job.product.width_inches, job.product.height_inches, job.product.quantity);
    println!("Material: {} {} {} on {:.2} in roll", job.material.brand, job.material.series, job.material.color_name, job.material.roll_width_inches);
    println!("Machine target: {} ({})", job.machine.target_type, job.machine.profile_id);
    println!(
        "Settings: {:.1} cm/s, {:.0} g, blade offset {:.2} mm",
        job.machine.settings.speed_cm_per_second, job.machine.settings.force_grams, job.machine.settings.blade_offset_mm
    );
    println!("Approval: {}", job.approval.status);
    match validate_job(&job) {
        Ok(()) => {
            let svg = read_artwork(&job)?;
            println!("Validation: PASS");
            print_plan(&job, &motion_plan(&job, &svg)?);
        }
        Err(error) => println!("Validation: FAIL ({error:#})"),
    }
    if state != "not imported" {
        let next = states::allowed_next(&state);
        println!("Allowed next states: {}", if next.is_empty() { "none (final)".into() } else { next.join(", ") });
    }
    Ok(())
}

fn list_machines(connection: &Connection) -> Result<()> {
    let mut statement = connection.prepare("SELECT machine_id, display_name, driver_type, status FROM machines ORDER BY machine_id")?;
    let rows = statement.query_map([], |row| Ok((
        row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?, row.get::<_, String>(3)?,
    )))?;
    println!("MACHINES");
    for row in rows {
        let (id, name, driver, status) = row?;
        println!("{id} | {name} | {driver} | {status}");
    }
    println!("Physical cutters: Roland GS-24 via `run --adapter roland-gs24` (USB, default {}). First time: `test-cut`.", roland::DEFAULT_DEVICE);
    Ok(())
}

fn approve(connection: &mut Connection, job_id: &str, yes: bool) -> Result<()> {
    let job = load_job(connection, job_id)?;
    let state = current_state(connection, job_id)?;
    states::check_transition(&state, "operator_approved")?;
    validate_job(&job)?;
    if !yes {
        println!("Approve {} ({}) for cutting on {} {} {}?", job.job_id, job.product.name, job.material.brand, job.material.series, job.material.color_name);
        print!("Check that this material is loaded, then type the job ID to confirm: ");
        std::io::stdout().flush()?;
        let mut answer = String::new();
        std::io::stdin().lock().read_line(&mut answer)?;
        if answer.trim() != job.job_id {
            bail!("Confirmation did not match. Job was not approved.");
        }
    }
    let operator = std::env::var("USER").or_else(|_| std::env::var("LOGNAME")).unwrap_or_else(|_| "unknown".into());
    update_state(connection, job_id, "operator_approved", &format!("approved locally by {operator}"))?;
    println!("{job_id}: ready -> operator_approved");
    println!("Next: signforge-engine run {job_id}");
    Ok(())
}

fn run_job(connection: &mut Connection, data_dir: &Path, job_id: &str, step_delay_ms: u64, adapter: Adapter, cutter: &CutterArgs) -> Result<()> {
    let machine = if adapter == Adapter::RolandGs24 { "Roland GS-24" } else { "fake plotter" };
    let job = load_job(connection, job_id)?;
    let state = current_state(connection, job_id)?;
    if state != "operator_approved" {
        bail!("{job_id} is {state}. A job must be operator_approved before it runs (signforge-engine approve {job_id}).");
    }
    // Re-check everything, including the artwork checksum, right before cutting.
    let svg = match verify_artwork(&job).and_then(|svg| validate_job(&job).map(|_| svg)) {
        Ok(svg) => svg,
        Err(error) => {
            update_state(connection, job_id, "ready", "pre-run check failed; returned to ready")?;
            return Err(error);
        }
    };
    let plan = motion_plan(&job, &svg)?;
    let roland_options = roland::Options { flip_feed: cutter.flip_feed, length_mm: plan.material_length_mm };
    // Open the cutter before the job is marked running, so a missing cable
    // leaves the job approved and ready to try again.
    let mut device = match adapter {
        Adapter::RolandGs24 => Some(std::io::BufWriter::new(roland::open_output(&cutter.device)?)),
        Adapter::FakePlotter => None,
    };

    let logs = data_dir.join("logs");
    fs::create_dir_all(&logs)?;
    let log_path = logs.join(format!("{job_id}-{}.log", Utc::now().format("%Y%m%dT%H%M%SZ")));
    let mut log = std::io::BufWriter::new(fs::File::create(&log_path)?);

    update_state(connection, job_id, "running", &format!("{machine} run started"))?;
    report_to_cloud(connection, job_id, "running", &format!("cutting on the {machine}"));
    println!("Running {job_id} on the {machine}");
    if device.is_some() {
        println!("Sending to {}. The cutter's PAUSE key stops the blade at once.", cutter.device.display());
    }
    println!("Log: {}", log_path.display());

    let result = (|| -> Result<&'static str> {
        let settings = plotter::Settings {
            speed_cm_per_s: job.machine.settings.speed_cm_per_second,
            force_grams: job.machine.settings.force_grams,
            blade_offset_mm: job.machine.settings.blade_offset_mm,
        };
        for (index, line) in plotter::header(job_id, &settings, &plan).into_iter().enumerate() {
            if index == 0 && device.is_some() {
                writeln!(log, "# SignForge Roland GS-24 run. Device: {}{}. Speed and force from the cutter's panel.", cutter.device.display(), if cutter.flip_feed { " (flip feed)" } else { "" })?;
            } else {
                writeln!(log, "{line}")?;
            }
        }
        if let Some(out) = device.as_mut() {
            roland::write_all(out, &roland::start())?;
        }
        let steps = plotter::steps(&plan);
        let mut blade_down = false;
        let mut position = motion::Point { x: 0.0, y: 0.0 };
        let check_every = if step_delay_ms > 0 { 1 } else { 50 };
        for (index, step) in steps.iter().enumerate() {
            if index % check_every == 0 {
                if let Some(out) = device.as_mut() {
                    out.flush()?;
                }
                match current_state(connection, job_id)?.as_str() {
                    "running" => {}
                    "canceled" => {
                        if blade_down {
                            writeln!(log, "BLADE_UP")?;
                        }
                        writeln!(log, "# CANCELED by operator at step {index} of {}", steps.len())?;
                        writeln!(log, "END")?;
                        if let Some(out) = device.as_mut() {
                            roland::write_all(out, &roland::finish())?;
                            out.flush()?;
                        }
                        return Ok("canceled");
                    }
                    "paused" => {
                        if blade_down {
                            writeln!(log, "BLADE_UP")?;
                        }
                        writeln!(log, "# PAUSED at step {index}")?;
                        log.flush()?;
                        if let Some(out) = device.as_mut() {
                            roland::write_all(out, "PU;")?;
                            out.flush()?;
                        }
                        println!("Paused. Waiting for resume or cancel...");
                        loop {
                            thread::sleep(Duration::from_millis(250));
                            match current_state(connection, job_id)?.as_str() {
                                "paused" => continue,
                                "running" => break,
                                "canceled" => {
                                    writeln!(log, "# CANCELED while paused")?;
                                    writeln!(log, "END")?;
                                    if let Some(out) = device.as_mut() {
                                        roland::write_all(out, &roland::finish())?;
                                        out.flush()?;
                                    }
                                    return Ok("canceled");
                                }
                                other => bail!("Job moved to unexpected state '{other}' while paused"),
                            }
                        }
                        writeln!(log, "# RESUMED")?;
                        if blade_down {
                            writeln!(log, "{}", plotter::Step::Move(position).render())?;
                            writeln!(log, "BLADE_DOWN")?;
                            if let Some(out) = device.as_mut() {
                                roland::write_all(out, &roland::command(&plotter::Step::Move(position), &roland_options))?;
                            }
                        }
                        println!("Resumed.");
                    }
                    other => bail!("Job moved to unexpected state '{other}' during the run"),
                }
            }
            writeln!(log, "{}", step.render())?;
            if let Some(out) = device.as_mut() {
                roland::write_all(out, &roland::command(step, &roland_options))?;
            }
            match step {
                plotter::Step::BladeDown => blade_down = true,
                plotter::Step::BladeUp => blade_down = false,
                plotter::Step::Move(p) | plotter::Step::Cut(p) => position = *p,
            }
            if step_delay_ms > 0 {
                log.flush()?;
                if let Some(out) = device.as_mut() {
                    out.flush()?;
                }
                thread::sleep(Duration::from_millis(step_delay_ms));
            }
        }
        for line in plotter::footer() {
            writeln!(log, "{line}")?;
        }
        log.flush()?;
        if let Some(out) = device.as_mut() {
            roland::write_all(out, &roland::finish())?;
            out.flush()?;
        }
        Ok("completed")
    })();

    log.flush().ok();
    match result {
        Ok("completed") => {
            update_state(connection, job_id, "completed", &format!("{machine} finished; log {}", log_path.display()))?;
            report_to_cloud(connection, job_id, "completed", &format!("cut on the {machine}"));
            println!("Completed {job_id}: {} paths, {:.1} in cut", plan.paths.len(), plan.cut_mm / motion::MM_PER_INCH);
            Ok(())
        }
        Ok(_) => {
            report_to_cloud(connection, job_id, "canceled", "canceled at the cutter");
            println!("{job_id} was canceled. Partial log kept at {}", log_path.display());
            Ok(())
        }
        Err(error) => {
            let state = current_state(connection, job_id).unwrap_or_default();
            if state == "running" || state == "paused" {
                if let Some(out) = device.as_mut() {
                    // Best effort: lift the blade if the cutter can still hear us.
                    let _ = roland::write_all(out, "PU;").and_then(|_| out.flush().map_err(Into::into));
                }
                update_state(connection, job_id, "failed", &format!("{machine} error: {error:#}"))?;
                report_to_cloud(connection, job_id, "failed", &format!("{error:#}"));
            }
            Err(error)
        }
    }
}

/// The first physical cut. Needs a person at the cutter with scrap vinyl loaded.
fn test_cut(cutter: &CutterArgs, yes: bool) -> Result<()> {
    let plan = roland::test_cut_plan();
    let options = roland::Options { flip_feed: cutter.flip_feed, length_mm: plan.material_length_mm };
    let program = roland::program(&plotter::steps(&plan), &options);
    let to_file = !cutter.device.starts_with("/dev");
    if !yes && !to_file {
        println!("TEST CUT on {}: a 1 inch square, a triangle and an L, about 3.5 in wide and 1.2 in long.", cutter.device.display());
        println!("Load SCRAP vinyl, set the origin and the blade force on the cutter's panel as you normally would.");
        print!("Type CUT to start (anything else stops): ");
        std::io::stdout().flush()?;
        let mut answer = String::new();
        std::io::stdin().lock().read_line(&mut answer)?;
        if answer.trim() != "CUT" {
            bail!("Test cut not started.");
        }
    }
    let mut out = roland::open_output(&cutter.device)?;
    out.write_all(program.as_bytes())?;
    out.flush()?;
    if to_file {
        println!("Wrote the test cut commands to {} ({} bytes). Nothing was cut.", cutter.device.display(), program.len());
    } else {
        println!("Sent. When it finishes, weed it and check:");
        println!("  1. The square measures 1 inch on each side.");
        println!("  2. Looking at the vinyl face up, the L has its foot to the RIGHT. If the foot points left, add --flip-feed from now on.");
        println!("  3. The cuts go through the vinyl but only lightly mark the backing paper (adjust force on the panel).");
    }
    Ok(())
}

const NOT_CONNECTED: &str = "This Pi is not connected to SignForge yet. In SignForge, Settings, Cutters, add the cutter and paste the line it shows.";

fn validate_command(connection: &mut Connection, job: &str) -> Result<()> {
    let production_job = load_job(connection, job)?;
    validate_job(&production_job)?;
    update_state(connection, &production_job.job_id, "validated", "validation passed")?;
    print_validation(&production_job);
    Ok(())
}

fn simulate_command(connection: &mut Connection, job: &str) -> Result<()> {
    let production_job = load_job(connection, job)?;
    validate_job(&production_job)?;
    update_state(connection, &production_job.job_id, "simulating", "virtual simulation started")?;
    let result = simulate(&production_job);
    if let Err(error) = &result {
        eprintln!("Simulation failed: {error:#}");
    }
    let next_state = if result.is_ok() { "ready" } else { "failed" };
    update_state(connection, &production_job.job_id, next_state, "virtual simulation finished")?;
    result
}

fn connect(connection: &Connection, url: &str, publishable_key: &str, cutter_key: &str) -> Result<()> {
    let link = cloud::Cloud::new(url, publishable_key, cutter_key)?;
    let (shop, cutter) = link.hello()?;
    link.save(connection)?;
    println!("Connected to {shop} as \"{cutter}\".");
    println!("Next: signforge-engine watch   (leave it running; new jobs appear here)");
    Ok(())
}

/// Fetches new jobs, and gets each one ready for the operator: import, check,
/// simulate. Nothing is cut: the operator still approves each job here.
fn pull_jobs(connection: &mut Connection, data_dir: &Path, link: &cloud::Cloud) -> Result<usize> {
    let jobs = link.pull()?;
    let inbox = data_dir.join("inbox");
    fs::create_dir_all(&inbox)?;
    for (code, job) in &jobs {
        let file = inbox.join(format!("{code}.production-job.json"));
        let prepared = (|| -> Result<String> {
            fs::write(&file, serde_json::to_string_pretty(job)?)?;
            import_job(connection, &file)?;
            validate_command(connection, code)?;
            simulate_command(connection, code)?;
            Ok(load_job(connection, code)?.product.name)
        })();
        match prepared {
            Ok(product) => {
                link.report(code, "received", "ready: approve it at the cutter to cut").ok();
                println!();
                println!("NEW JOB {code}: {product}");
                println!("  Load the vinyl, then:  signforge-engine approve {code}");
                println!("  and then:              signforge-engine run {code} --adapter roland-gs24");
            }
            Err(error) => {
                eprintln!("Job {code} could not be prepared: {error:#}");
                link.report(code, "failed", &format!("{error:#}")).ok();
            }
        }
    }
    Ok(jobs.len())
}

fn watch(connection: &mut Connection, data_dir: &Path, every: u64) -> Result<()> {
    let link = cloud::Cloud::load(connection)?.context(NOT_CONNECTED)?;
    let (shop, cutter) = link.hello()?;
    println!("Watching for jobs from {shop} for \"{cutter}\" every {every} seconds. Ctrl+C to stop.");
    loop {
        if let Err(error) = pull_jobs(connection, data_dir, &link) {
            // Keep going through a dropped connection; say so once per failure.
            eprintln!("{}: {error:#}", Utc::now().format("%H:%M:%S"));
        }
        thread::sleep(Duration::from_secs(every));
    }
}

/// Tells SignForge about a job's progress, if this Pi is connected. Never stops a cut.
fn report_to_cloud(connection: &Connection, job_id: &str, status: &str, note: &str) {
    if let Ok(Some(link)) = cloud::Cloud::load(connection) {
        if let Err(error) = link.report(job_id, status, note) {
            eprintln!("(Could not tell SignForge the job is {status}: {error:#})");
        }
    }
}

fn now() -> String { Utc::now().to_rfc3339() }

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = include_str!("../../packages/production-contract/examples/SF-DEMO-1001.production-job.json");

    fn sample_job() -> ProductionJob {
        serde_json::from_str(SAMPLE).expect("sample job parses")
    }

    #[test]
    fn sample_job_passes_validation() {
        validate_job(&sample_job()).expect("sample job is valid");
    }

    #[test]
    fn checksum_accepts_uppercase_hex() {
        let mut job = sample_job();
        job.artwork.sha256 = job.artwork.sha256.to_ascii_uppercase();
        verify_artwork(&job).expect("uppercase digest is accepted");
    }

    #[test]
    fn modified_artwork_is_rejected() {
        let mut job = sample_job();
        let svg = job.artwork.source.inline_svg.take().unwrap();
        job.artwork.source.inline_svg = Some(svg.replace("</svg>", "<rect width=\"1\" height=\"1\"/></svg>"));
        let error = validate_job(&job).unwrap_err().to_string();
        assert!(error.contains("checksum mismatch"), "{error}");
    }

    #[test]
    fn placeholder_checksum_is_rejected() {
        let mut job = sample_job();
        job.artwork.sha256 = "0".repeat(64);
        assert!(validate_job(&job).is_err());
    }
}
