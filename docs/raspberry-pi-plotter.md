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

## Step 3: the Roland adapter (Milestones 7, after the probe)

Written only once the probe confirms how the cutter connects. Expected shape:

- A `roland-gs24` adapter next to `fake-plotter`, using the same motion plan
  the simulator and fake plotter use. The GS-24 is expected to take CAMM-GL III
  (HP-GL style) commands; the probe and the Roland manual confirm this first.
- `signforge-engine test-cut`: a small square and triangle on scrap vinyl. It
  is the first physical command and needs the operator at the machine.
- Speed and force come from the material settings. They are never guessed:
  the first values are copied from the cutter's own panel.
- Abort: Ctrl+C or `cancel` stops sending, lifts the blade and ends the job
  safely. Everything is logged under the engine's `logs/` folder.
- A udev rule so the engine runs as a normal user, not root.

The first real cut is a small square and triangle on scrap vinyl, with Marc at
the machine.

## Step 4: local screen on the Pi (Milestone 8)

A page at `http://signforge.local` on the shop network: queue, preview, "material
loaded", test cut, start, pause, cancel and logs. The command line stays as the
backup.

## Step 5: cloud queue (Milestone 9)

- The Pi gets its own revocable appliance key (not a user's password, and not
  the Supabase secret key).
- It downloads approved jobs from `production_jobs`, checks schema, approval and
  checksum, keeps a local copy, and reports progress back.
- The operator still confirms each cut at the Pi.

## Step 6: appliance packaging (Milestone 10)

A `systemd` service that starts on boot, a dedicated `signforge` user, udev
rules, log rotation, and an installer and uninstaller.

## What Marc needs to do, in order

1. Step 1 on the Pi (30 min). Tell Claude whether `cargo build` worked.
2. Step 2 with the GS-24 plugged in and on (15 min). Paste the probe file.
3. When the adapter is written: an hour at the GS-24 with scrap vinyl for the
   first test cut.
