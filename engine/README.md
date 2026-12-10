# SignForge Engine

SignForge Engine is the Linux and Raspberry Pi production component for SignForge.

Version 0.3:

- accepts the shared production-job JSON format
- validates approved vinyl-cut jobs and verifies the artwork SHA-256
- stores jobs in SQLite with a timestamped state history and enforced state transitions
- converts SVG artwork into a machine-independent motion plan
- runs operator-approved jobs through a **fake plotter**, which writes a command log instead of driving hardware

It deliberately does **not** send USB commands to a physical cutter.

## Supported systems

- Raspberry Pi OS 64-bit on Raspberry Pi 3, 4, or 5
- Debian 64-bit
- Ubuntu 64-bit
- Standard x86_64 or ARM64 Linux development machines

## Install Rust

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
```

## Build

From the repository root:

```bash
cd engine
cargo build --release
```

The executable will be located at:

```text
target/release/signforge-engine
```

## Tests

```bash
cd engine
cargo test
```

## Walk the sample job through production

From the `engine` directory (`E` is shorthand for the binary):

```bash
E=./target/release/signforge-engine

$E status
$E import ../packages/production-contract/examples/SF-DEMO-1001.production-job.json
$E queue
$E validate SF-DEMO-1001
$E simulate SF-DEMO-1001        # motion plan summary; moves the job to ready
$E inspect SF-DEMO-1001         # details, plan and allowed next states
$E approve SF-DEMO-1001         # operator types the job ID to confirm
$E run SF-DEMO-1001             # fake plotter; writes .signforge/logs/<job>-<time>.log
$E history SF-DEMO-1001
$E machines
```

To try pause, resume and cancel, slow the run down and use a second terminal:

```bash
$E run SF-DEMO-1001 --step-delay-ms 200
# in another terminal
$E pause SF-DEMO-1001
$E resume SF-DEMO-1001
$E cancel SF-DEMO-1001
```

## Commands

| Command | What it does |
| --- | --- |
| `status` | Engine version, platform, database and job counts |
| `import <file>` | Validate and store a production job. Refused if the job is already approved, running or completed. |
| `validate <job>` | Re-check a job by ID or file path |
| `queue` | List open jobs in priority order |
| `simulate <job>` | Build the motion plan and print cut and travel distance, blade lifts, material length and run time |
| `inspect <job>` | Job details, validation result, motion plan and allowed next states |
| `machines` | Known machine adapters |
| `approve <job> [--yes]` | Local operator confirmation: `ready` → `operator_approved` |
| `run <job> [--step-delay-ms N]` | Run an approved job on the fake plotter |
| `run <job> --adapter roland-gs24 [--device PATH] [--flip-feed]` | Cut an approved job on the Roland GS-24 over USB (default `/dev/usb/lp0`; a non-`/dev` path writes the commands to a file instead). Speed and force come from the cutter's panel. |
| `connect <url> <publishable key> <cutter key>` | Link this Pi to SignForge (paste the line from Settings, Cutters). `disconnect` forgets it. |
| `pull` / `watch [--every 15]` | Fetch jobs sent from the Design Studio, once or continuously; each is imported, validated and simulated, never cut until approved here. Progress is reported back. |
| `test-cut [--device PATH] [--flip-feed]` | First physical cut: 1 in square, triangle and L on scrap vinyl. See `docs/raspberry-pi-plotter.md` Step 3. |
| `pause`, `resume`, `cancel <job>` | Control a running job. The run loop checks between steps. |
| `set-state <job> <state>` | Manual state change, still subject to the transition rules |
| `history <job>` | Timestamped state history |

## Motion plan

`src/motion.rs` turns the SVG into cut paths in millimetres, measured from the top-left of the material with Y running along the roll.

- **Supported:** `rect`, `line`, `polyline`, `polygon`, `circle`, `ellipse`, and `path` with `M L H V C S Q T Z` (absolute and relative). Curves are flattened into short straight segments.
- **Applied from the job:** scale from the viewBox to the artwork's physical size, mirror, orientation (`as_designed`, `rotate_90`, or `auto`, which turns the artwork only when that is the only way it fits the roll), copies, spacing, weed border and passes.
- **Rejected with a clear error:** live text, `transform` attributes, arcs (`A`), raster images, `<use>`, a missing viewBox, and artwork that does not fit the roll.

Paths are ordered nearest-first to reduce travel. The same plan feeds the Roland GS-24 adapter (`src/roland.rs`).

## Fake plotter log

```text
# SignForge fake plotter log. No hardware was driven.
INIT
SPEED 15.0
FORCE 90
BLADE_OFFSET 0.250
MOVE 234.950 120.650
BLADE_DOWN
CUT 234.950 419.100
...
BLADE_UP
MOVE 0.000 0.000
END
```

The log records pauses, resumes and cancellation. On pause the blade is lifted. On resume it returns to the same point before lowering.

## Local database

By default, the engine creates:

```text
engine/.signforge/signforge.db
```

The SQLite database uses WAL journaling for resilience and contains:

- `jobs`
- `job_history`
- `machines`
- `materials`
- `settings`

A different appliance data location can be selected with:

```bash
signforge-engine --data-dir /var/lib/signforge status
```

For a production Raspberry Pi, `/var/lib/signforge` is the recommended eventual location.

## Job states and allowed transitions

| From | Allowed next states |
| --- | --- |
| `imported` | validated, failed, canceled |
| `validated` | validated, queued, simulating, failed, canceled |
| `queued` | validated, simulating, ready, failed, canceled |
| `simulating` | ready, failed |
| `ready` | validated, queued, simulating, operator_approved, failed, canceled |
| `operator_approved` | ready, running, canceled |
| `running` | paused, completed, failed, canceled |
| `paused` | running, failed, canceled |
| `failed` | validated, canceled |
| `completed`, `canceled` | none (final) |

A job can only run after local operator approval. Every change is timestamped in `job_history`.

## Safety boundaries

- Only schema version `0.1` is accepted.
- Only approved `vinyl_cut` jobs are accepted.
- Only SVG artwork is accepted, and text must already be converted to outlines.
- The artwork must match the job's `artwork.sha256`. A job whose artwork changed after approval is rejected at import, validate, approve and run.
- The job, including its weed border, must fit the stated roll width.
- The machine target must be `virtual_cutter`.
- Running requires local operator approval. Cloud approval alone never starts a cut.
- The Roland GS-24 adapter (CAMM-GL III mode 2 over USB) is built but has not yet cut on real hardware; `test-cut` confirms units and mirroring first.

## Next milestone

Milestone 6 is investigating how the Roland GS-24 talks to Linux. It needs the physical machine: USB IDs, device class, permissions, whether CUPS is involved, and its command language. No hardware driver will be written until those facts are confirmed on the actual cutter.
