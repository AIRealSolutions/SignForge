//! Allowed job-state transitions.
//!
//! Every state change, whether from a command or from `set-state`, goes through
//! [`check_transition`]. A job can only reach `running` after an operator has
//! approved it locally, and `completed` and `canceled` are final.

use anyhow::{bail, Result};

pub const ALL_STATES: &[&str] = &[
    "imported",
    "validated",
    "queued",
    "ready",
    "simulating",
    "operator_approved",
    "running",
    "paused",
    "completed",
    "failed",
    "canceled",
];

/// States a job may move to from `from`.
pub fn allowed_next(from: &str) -> &'static [&'static str] {
    match from {
        "imported" => &["validated", "failed", "canceled"],
        "validated" => &["validated", "queued", "simulating", "failed", "canceled"],
        "queued" => &["validated", "simulating", "ready", "failed", "canceled"],
        "simulating" => &["ready", "failed"],
        "ready" => &["validated", "queued", "simulating", "operator_approved", "failed", "canceled"],
        "operator_approved" => &["ready", "running", "canceled"],
        "running" => &["paused", "completed", "failed", "canceled"],
        "paused" => &["running", "failed", "canceled"],
        "failed" => &["validated", "canceled"],
        // completed and canceled are final.
        _ => &[],
    }
}

pub fn check_transition(from: &str, to: &str) -> Result<()> {
    if !ALL_STATES.contains(&to) {
        bail!("Unknown state '{to}'");
    }
    if allowed_next(from).contains(&to) {
        return Ok(());
    }
    let options = allowed_next(from);
    if options.is_empty() {
        bail!("Job is {from}, which is final. No further state changes are allowed.");
    }
    bail!("Cannot move a job from {from} to {to}. Allowed from {from}: {}", options.join(", "));
}

/// Re-importing replaces the stored job. That is never allowed once an operator
/// has approved it, while it is cutting, or after it has finished.
pub fn can_reimport(current: &str) -> bool {
    !matches!(current, "operator_approved" | "running" | "paused" | "completed")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn happy_path_is_allowed() {
        let path = ["imported", "validated", "simulating", "ready", "operator_approved", "running", "completed"];
        for pair in path.windows(2) {
            check_transition(pair[0], pair[1]).unwrap_or_else(|e| panic!("{} -> {}: {e}", pair[0], pair[1]));
        }
    }

    #[test]
    fn cannot_skip_to_completed() {
        assert!(check_transition("imported", "completed").is_err());
    }

    #[test]
    fn running_requires_operator_approval() {
        for from in ["imported", "validated", "queued", "ready", "simulating"] {
            assert!(check_transition(from, "running").is_err(), "{from} -> running should be blocked");
        }
        assert!(check_transition("operator_approved", "running").is_ok());
        assert!(check_transition("paused", "running").is_ok());
    }

    #[test]
    fn final_states_are_final() {
        for from in ["completed", "canceled"] {
            for to in ALL_STATES {
                assert!(check_transition(from, to).is_err(), "{from} -> {to} should be blocked");
            }
        }
    }

    #[test]
    fn every_target_is_a_known_state() {
        for from in ALL_STATES {
            for to in allowed_next(from) {
                assert!(ALL_STATES.contains(to), "{from} -> {to} is not a known state");
            }
        }
    }

    #[test]
    fn reimport_blocked_after_approval() {
        assert!(can_reimport("ready"));
        assert!(can_reimport("failed"));
        assert!(!can_reimport("operator_approved"));
        assert!(!can_reimport("running"));
        assert!(!can_reimport("completed"));
    }
}
