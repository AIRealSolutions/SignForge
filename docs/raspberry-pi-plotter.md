# Raspberry Pi to GS-24 plan

Goal: the Raspberry Pi that Marc already has running sits next to the Roland
GS-24, runs the SignForge engine, and cuts approved jobs. A person at the
machine confirms each cut.

This document fills in Milestones 6 to 10 of
[`production-engine-roadmap.md`](production-engine-roadmap.md) for the Pi.

## How it fits together

```text
Browser (Design Studio)         Supabase                        Raspberry Pi by the cutter
  approved job  ──────────▶  production_jobs  ──────────▶  signforge-engine
                                (queue)          pull         import → validate → simulate
                                                              operator confirms on the Pi
                                                              GS-24 over USB
```

- The Pi **pulls** jobs. Nothing on the internet can push a cut to it.
- Cloud approval alone never starts the cutter (roadmap Milestone 9). The
  engine still asks for the job ID to be typed at the Pi.
- Until the cloud link exists, jobs move by file: "Download job" in the Design
  Studio, copy the file to the Pi, run the engine.

## Step 1: put the engine on the Pi (about 30 minutes, can be done now)

On the Pi (64-bit Raspberry Pi OS recommended):

```bash
sudo apt update && sudo apt install -y git build-essential usbutils
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh   # choose the default install
source "$HOME/.cargo/env"
git clone https://github.com/AIRealSolutions/SignForge.git
cd SignForge/engine
cargo build --release          # first build takes 10–20 minutes on a Pi 4
./target/release/signforge-engine --help
```

Check it works with the built-in fake plotter (nothing physical moves):

```bash
E=./target/release/signforge-engine
$E import ../packages/production-contract/examples/SF-DEMO-1001.production-job.json
$E validate SF-DEMO-1001
$E simulate SF-DEMO-1001
$E approve SF-DEMO-1001         # type the job ID when asked
$E run SF-DEMO-1001 --adapter fake-plotter
```

## Step 2: probe the GS-24 (Milestone 6, about 15 minutes)

Plug the GS-24 into the Pi with USB and switch it on. Load nothing; the probe
**does not send anything to the cutter**. It only reads what Linux reports.

```bash
cd ~/SignForge
bash engine/tools/pi-probe.sh
```

It writes `gs24-probe-<date>.txt` in the current folder. Send that file to Claude
(paste it into the chat). It answers the Milestone 6 questions:

| Question | Where the probe looks |
|---|---|
| USB vendor and product IDs | `lsusb` (Roland DG is expected to be vendor `0b75`) |
| Linux device class | `lsusb -v` interface class (printer class 7 expected) |
| Device file | `/dev/usb/lp*`, `/dev/ttyUSB*`, `/dev/ttyACM*` |
| Permissions and udev | `ls -l`, `udevadm info`, your user's groups |
| Whether CUPS is involved | `lpstat -v`, whether CUPS is installed |
| Kernel messages | `dmesg` lines about USB and `usblp` |

## Probe results (Marc's Pi, 2026-12-10)

- Pi: Raspberry Pi 3 Model B+ (1 GB), Debian 13 (trixie) 64-bit, user `govhome`.
- GS-24 found: USB `0b75:0405` "Roland DG GS-24", printer class 7, bidirectional,
  bulk endpoints, kernel driver `usblp`, device file **`/dev/usb/lp0`** (owner
  `root:lp`, mode 660). This is the engine's default device, so no `--device`
  is needed.
- `govhome` was **not** in the `lp` group at probe time: run
  `sudo usermod -aG lp $USER` and log out and back in before the test cut.
- CUPS is installed with no printers. Do not add the GS-24 as a CUPS printer;
  the engine writes to `/dev/usb/lp0` directly.
- A Pi 3B+ has 1 GB of memory: if `cargo build --release` stops with
  "killed" or an out-of-memory error, run `cargo build --release -j 1`
  (slower, about 30–60 minutes).

## Step 3: the first test cut (Milestone 7, adapter built 2026-12-11)

The `roland-gs24` adapter is built. It sends Roland CAMM-GL III mode 2 (HP-GL
style) commands over USB, using the same motion plan as the simulator and the
fake plotter. Pull the latest code on the Pi and rebuild first:

```bash
cd ~/SignForge && git pull && cd engine && cargo build --release
E=./target/release/signforge-engine
ls /dev/usb/                     # the GS-24 normally shows up as lp0
sudo usermod -aG lp $USER        # once; then log out and back in
```

Optional, nothing moves: write the commands to a file and look at them.

```bash
$E test-cut --device ~/test-cut.plt && cat ~/test-cut.plt
```

The real test cut. Load **scrap** vinyl, set the origin and the blade force on
the cutter's panel the way you normally do, then:

```bash
$E test-cut                      # asks you to type CUT
```

It cuts a 1 inch square, a triangle and an "L" (about 3.5 in wide, 1.2 in
long). Weed it and check:

1. The square is 1 inch on each side. If it is 4 times too big or too small,
   set the cutter's COMMAND menu to CAMM-GL III mode 2 (or AUTO) and try again.
2. With the vinyl face up, the L's foot points to the **right**. If it points
   left, the cut is a mirror image: add `--flip-feed` to `test-cut` and to
   every `run` from then on.
3. The blade goes through the vinyl and only lightly marks the backing. Adjust
   force on the panel, not in SignForge.

Then a real job (from the Design Studio's "Download job", copied to the Pi):

```bash
$E import ~/my-sign.production-job.json
$E validate MY-JOB-ID && $E simulate MY-JOB-ID
$E approve MY-JOB-ID             # type the job ID with the vinyl loaded
$E run MY-JOB-ID --adapter roland-gs24
```

What to know:

- **Speed, force and blade offset come from the cutter's panel.** SignForge
  sends no speed or force commands, so it never overrides what you set.
- **Stopping:** the cutter's own PAUSE key stops the blade at once. From
  another terminal, `$E pause MY-JOB-ID` or `$E cancel MY-JOB-ID` stops
  SignForge sending; the cutter finishes the few commands it already has, then
  lifts the blade.
- When the job ends the blade lifts and returns to the origin; feed the vinyl
  out from the panel as usual.
- Every run is logged under `.signforge/logs/`.
- Units are 0.025 mm per step (1 inch = 1016). Plan X (across the roll) is sent
  as the cutter's Y, and plan Y (along the roll) as its X.

## Step 4: local screen on the Pi (Milestone 8)

A page at `http://signforge.local` on the shop network: queue, preview, "material
loaded", test cut, start, pause, cancel and logs. The command line stays as the
backup.

## Step 5: send jobs over the internet (Milestone 9, built 2026-12-10)

Once: run the 2026-12-15 SQL in Supabase, then in SignForge go to
**Settings, Cutters**, type a name (GS-24) and press **Add cutter**. It shows a
line once. On the Pi:

```bash
cd ~/SignForge && git pull && cd engine && cargo build --release -j 1
# paste the line from Settings, for example:
./target/release/signforge-engine connect https://<project>.supabase.co <publishable key> sfc_...
./target/release/signforge-engine watch      # leave this window open
```

Every job after that:

1. In the Design Studio, tick **Customer approved this artwork** and type who
   approved it, pick the cutter as the **Device**, press **Send to production**.
2. Within 15 seconds the Pi's `watch` window prints `NEW JOB SF-...`. The job is
   checked and simulated but **not cut**.
3. Load the vinyl, then in a second Terminal window:
   `./target/release/signforge-engine approve SF-...` (type the job ID) and
   `./target/release/signforge-engine run SF-... --adapter roland-gs24`.
4. Settings, Cutters shows each job: waiting, at the cutter, cutting, cut.

How it is kept safe:

- The Pi holds only its own **cutter key** (stored hashed in SignForge, shown
  once), the project URL and the publishable key. No password, no secret key.
  Removing the cutter in Settings turns its key off at once.
- The Pi **asks** for jobs; nothing on the internet can start the cutter. Only
  approved artwork can be sent, the engine re-checks approval and the artwork
  checksum, and the operator still types the job ID at the Pi.
- A job the Pi has not picked up can be taken back in Settings.
- `signforge-engine disconnect` makes the Pi forget the key.

## Step 6: appliance packaging (Milestone 10)

A `systemd` service that starts on boot, a dedicated `signforge` user, udev
rules, log rotation, and an installer and uninstaller.

## What Marc needs to do, in order (one visit, about 1.5 hours)

1. Step 1 on the Pi (30 min). If `cargo build` fails, paste the error to Claude.
2. Step 2 with the GS-24 plugged in and on (15 min). Paste the probe file to
   Claude (it helps if anything below misbehaves).
3. Step 3: the test cut on scrap vinyl, then a small real job. Tell Claude the
   three checks (square size, which way the L's foot points, cut depth).
