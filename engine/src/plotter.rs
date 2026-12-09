//! Fake plotter adapter.
//!
//! Translates a motion plan into a human-readable command log instead of
//! sending anything to hardware. It exercises the same run loop (pause,
//! resume, cancel, completion) a physical adapter will use, without risking
//! vinyl or equipment.

use crate::motion::{MotionPlan, Point};

/// Machine settings written at the top of the log.
pub struct Settings {
    pub speed_cm_per_s: f64,
    pub force_grams: f64,
    pub blade_offset_mm: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    Move(Point),
    BladeDown,
    Cut(Point),
    BladeUp,
}

impl Step {
    pub fn render(&self) -> String {
        match self {
            Step::Move(p) => format!("MOVE {:.3} {:.3}", p.x, p.y),
            Step::BladeDown => "BLADE_DOWN".into(),
            Step::Cut(p) => format!("CUT {:.3} {:.3}", p.x, p.y),
            Step::BladeUp => "BLADE_UP".into(),
        }
    }
}

pub fn header(job_id: &str, settings: &Settings, plan: &MotionPlan) -> Vec<String> {
    vec![
        "# SignForge fake plotter log. No hardware was driven.".into(),
        format!("# Job: {job_id}"),
        "# Units: mm. Origin: top-left of material, Y runs along the roll.".into(),
        format!(
            "# Paths: {} | Cut: {:.1} mm | Travel: {:.1} mm | Estimated: {:.1} s",
            plan.paths.len(),
            plan.cut_mm,
            plan.travel_mm,
            plan.estimated_seconds
        ),
        "INIT".into(),
        format!("SPEED {:.1}", settings.speed_cm_per_s),
        format!("FORCE {:.0}", settings.force_grams),
        format!("BLADE_OFFSET {:.3}", settings.blade_offset_mm),
    ]
}

/// The motion steps, in cutting order. The run loop checks for pause and
/// cancel between steps.
pub fn steps(plan: &MotionPlan) -> Vec<Step> {
    let mut steps = Vec::new();
    for path in &plan.paths {
        steps.push(Step::Move(path[0]));
        steps.push(Step::BladeDown);
        for point in &path[1..] {
            steps.push(Step::Cut(*point));
        }
        steps.push(Step::BladeUp);
    }
    steps
}

pub fn footer() -> Vec<String> {
    vec!["MOVE 0.000 0.000".into(), "END".into()]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::motion::{plan, Orientation, PlanOptions};

    #[test]
    fn every_path_is_bracketed_by_blade_down_and_up() {
        let svg = r#"<svg viewBox="0 0 10 10"><rect x="1" y="1" width="2" height="2"/><line x1="5" y1="5" x2="8" y2="5"/></svg>"#;
        let options = PlanOptions {
            artwork_width_in: 1.0,
            artwork_height_in: 1.0,
            roll_width_in: 24.0,
            copies: 1,
            spacing_in: 0.0,
            mirror: false,
            orientation: Orientation::AsDesigned,
            weed_border: false,
            weed_margin_in: 0.0,
            passes: 1,
            speed_cm_per_s: 10.0,
        };
        let plan = plan(svg, &options).unwrap();
        let steps = steps(&plan);
        let downs = steps.iter().filter(|s| **s == Step::BladeDown).count();
        let ups = steps.iter().filter(|s| **s == Step::BladeUp).count();
        assert_eq!(downs, plan.paths.len());
        assert_eq!(ups, plan.paths.len());
        assert!(matches!(steps[0], Step::Move(_)));
        assert_eq!(steps[1], Step::BladeDown);
        assert_eq!(steps.last(), Some(&Step::BladeUp));
        assert_eq!(steps[2].render(), format!("CUT {:.3} {:.3}", 3.0 * 2.54, 1.0 * 2.54));
    }
}
