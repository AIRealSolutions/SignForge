//! Roland GS-24 adapter: turns motion-plan steps into CAMM-GL III mode 2
//! (HP-GL style) commands and writes them to the cutter.
//!
//! What is settled and what the first test cut confirms:
//! - Units: 0.025 mm per step (40 per mm), the GS-24's CAMM-GL III mode 2
//!   software resolution. The 1 inch square in `test-cut` checks this.
//! - Axes: X runs along the material (feed), Y across it (carriage), origin at
//!   the origin point set on the cutter. A plan point (x across, y along) is
//!   sent as X = y, Y = x, which is a turn, not a mirror image. If the "L" in
//!   the test cut comes out backwards, `--flip-feed` mirrors X once and is kept
//!   for every later job.
//! - Speed, force and blade offset are left to the cutter's own panel: no
//!   command here changes them, so nothing is guessed.
//! - The cutter keeps a buffer. Pausing or canceling here stops new commands at
//!   once; what the cutter already received still runs (usually a few seconds).
//!   The cutter's own PAUSE key stops the blade immediately.

use crate::motion::{MotionPlan, Point, MM_PER_INCH};
use crate::plotter::Step;
use anyhow::{bail, Context, Result};
use std::io::Write;
use std::path::Path;

pub const STEPS_PER_MM: f64 = 40.0;
pub const DEFAULT_DEVICE: &str = "/dev/usb/lp0";

#[derive(Clone, Copy, Debug, Default)]
pub struct Options {
    /// Mirror along the feed (X) axis, for a cutter whose feed runs the other way.
    pub flip_feed: bool,
    /// Length of the job along the roll in mm (needed for `flip_feed`).
    pub length_mm: f64,
}

/// Plan point (mm) to cutter steps (X along the roll, Y across it).
pub fn to_steps(point: Point, options: &Options) -> (i64, i64) {
    let along = if options.flip_feed { options.length_mm - point.y } else { point.y };
    ((along * STEPS_PER_MM).round() as i64, (point.x * STEPS_PER_MM).round() as i64)
}

pub fn start() -> String {
    // IN: reset to defaults. PA: absolute coordinates. PU: blade up.
    "IN;PA;PU;".into()
}

pub fn command(step: &Step, options: &Options) -> String {
    match step {
        Step::Move(p) => {
            let (x, y) = to_steps(*p, options);
            format!("PU{x},{y};")
        }
        Step::Cut(p) => {
            let (x, y) = to_steps(*p, options);
            format!("PD{x},{y};")
        }
        Step::BladeDown => String::new(), // the next PD lowers the blade
        Step::BladeUp => "PU;".into(),
    }
}

/// Blade up and back to the origin, so the cut can be fed out from the panel.
pub fn finish() -> String {
    "PU;PU0,0;".into()
}

/// The whole job as one command string (for `--output` files and tests).
pub fn program(steps: &[Step], options: &Options) -> String {
    let mut out = start();
    for step in steps {
        out.push_str(&command(step, options));
    }
    out.push_str(&finish());
    out
}

/// Where the commands go: the cutter's USB device, or a file to inspect.
pub fn open_output(device: &Path) -> Result<std::fs::File> {
    let is_device = device.starts_with("/dev");
    if is_device && !device.exists() {
        bail!(
            "No cutter at {}. Is the GS-24 plugged in by USB and switched on? `ls /dev/usb/` lists printer-class devices; pass --device if it is another one.",
            device.display()
        );
    }
    let file = if is_device {
        std::fs::OpenOptions::new().write(true).open(device)
    } else {
        std::fs::File::create(device)
    };
    file.with_context(|| {
        if is_device {
            format!(
                "Could not open {}. If it says permission denied, run `sudo usermod -aG lp $USER`, log out and back in, and try again.",
                device.display()
            )
        } else {
            format!("Could not write {}", device.display())
        }
    })
}

pub fn write_all(out: &mut impl Write, text: &str) -> Result<()> {
    if !text.is_empty() {
        out.write_all(text.as_bytes())?;
    }
    Ok(())
}

/// The first physical cut: a 1 inch square, a triangle and a 1 inch tall "L",
/// in mm from the origin. The square checks size; the L shows a mirror image.
pub fn test_cut_paths() -> Vec<Vec<Point>> {
    let inch = MM_PER_INCH;
    let p = |x: f64, y: f64| Point { x, y };
    let square = vec![p(5.0, 5.0), p(5.0 + inch, 5.0), p(5.0 + inch, 5.0 + inch), p(5.0, 5.0 + inch), p(5.0, 5.0)];
    let tx = 10.0 + inch;
    let triangle = vec![p(tx, 5.0 + inch), p(tx + inch / 2.0, 5.0), p(tx + inch, 5.0 + inch), p(tx, 5.0 + inch)];
    // An L read with the design's top at the top: tall stem on the left, foot to the right.
    let lx = 15.0 + 2.0 * inch;
    let t = 4.0;
    let l = vec![
        p(lx, 5.0),
        p(lx + t, 5.0),
        p(lx + t, 5.0 + inch - t),
        p(lx + inch * 0.6, 5.0 + inch - t),
        p(lx + inch * 0.6, 5.0 + inch),
        p(lx, 5.0 + inch),
        p(lx, 5.0),
    ];
    vec![square, triangle, l]
}

pub fn test_cut_plan() -> MotionPlan {
    let paths = test_cut_paths();
    let cut_mm = paths.iter().map(|path| path.windows(2).map(|w| w[0].distance(w[1])).sum::<f64>()).sum();
    MotionPlan {
        rotated: false,
        blade_lifts: paths.len(),
        paths,
        cut_mm,
        travel_mm: 0.0,
        material_length_mm: 5.0 + MM_PER_INCH + 5.0,
        estimated_seconds: 0.0,
        warnings: vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plotter;

    #[test]
    fn one_inch_is_1016_steps_and_axes_turn_without_mirroring() {
        let o = Options::default();
        assert_eq!(to_steps(Point { x: 25.4, y: 0.0 }, &o), (0, 1016));
        assert_eq!(to_steps(Point { x: 0.0, y: 25.4 }, &o), (1016, 0));
        // Sending (x, y) as (y, x) mirrors once; Y-down artwork to the cutter's
        // Y-up axes mirrors again, so the shape is turned, never reversed.
        let flipped = Options { flip_feed: true, length_mm: 100.0 };
        assert_eq!(to_steps(Point { x: 0.0, y: 0.0 }, &flipped), (4000, 0));
        assert_eq!(to_steps(Point { x: 0.0, y: 100.0 }, &flipped), (0, 0));
    }

    #[test]
    fn program_lifts_the_blade_between_paths_and_ends_at_origin() {
        let plan = test_cut_plan();
        let steps = plotter::steps(&plan);
        let text = program(&steps, &Options::default());
        assert!(text.starts_with("IN;PA;PU;"));
        assert!(text.ends_with("PU;PU0,0;"));
        // Square: move to its corner with the blade up, then four cuts.
        assert!(text.contains("PU200,200;PD200,1216;PD1216,1216;PD1216,200;PD200,200;PU;"));
        // Start, between each pair of paths, and the finish: the blade is always up before a move.
        assert_eq!(text.matches("PU;PU").count(), plan.paths.len() + 1);
        assert!(!text.contains("VS") && !text.contains("FS"), "speed and force stay on the cutter's panel");
    }

    #[test]
    fn test_cut_square_is_one_inch() {
        let paths = test_cut_paths();
        let xs: Vec<f64> = paths[0].iter().map(|p| p.x).collect();
        let ys: Vec<f64> = paths[0].iter().map(|p| p.y).collect();
        let span = |v: &[f64]| v.iter().cloned().fold(f64::MIN, f64::max) - v.iter().cloned().fold(f64::MAX, f64::min);
        assert!((span(&xs) - 25.4).abs() < 1e-9 && (span(&ys) - 25.4).abs() < 1e-9);
        for path in &paths {
            assert_eq!(path.first(), path.last(), "test shapes are closed");
        }
    }

    #[test]
    fn missing_device_says_what_to_check() {
        let error = open_output(Path::new("/dev/usb/signforge-no-such-cutter")).unwrap_err().to_string();
        assert!(error.contains("plugged in"), "{error}");
    }
}
