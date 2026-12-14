//! Customer Guard auto-admission (gated). Evaluates host + source + workload
//! signals and returns Admit / Queue / Block with clear reasons.
//! Does NOT weaken existing Guard thresholds or bypass development
//! `authorize_canonical_session`. Frozen / founder profiles keep this OFF.

use serde::{Deserialize, Serialize};

/// Env gate — must be exactly "1". Never on by default.
pub const CUSTOMER_AUTO_ADMIT_ENV: &str = "TIPPY_GUARD_CUSTOMER_AUTO_ADMIT";

/// Profiles that must never use customer auto-admit (founder freeze / acceptance).
const FROZEN_PROFILE_MARKERS: &[&str] = &[
    "founder",
    "df86e12min",
    "acceptance",
    "freeze",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutoAdmitInput {
    pub avail_phys_mb: f64,
    pub commit_headroom_mb: f64,
    pub gpu_free_mb: Option<f64>,
    pub disk_free_gb: f64,
    pub source_duration_sec: f64,
    pub source_bytes: u64,
    pub active_intensive_jobs: u32,
    pub has_checkpoint: bool,
    pub pressure_level: String,
    pub crash_recovery: bool,
    pub emergency_active: bool,
    pub restart_loop_blocked: bool,
    pub tippy_profile: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutoAdmitLimits {
    pub window_sec: u32,
    pub max_workers: u32,
    pub queue_behind_obs: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "verdict", rename_all = "camelCase")]
pub enum AutoAdmitVerdict {
    Admit {
        reason: String,
        limits: AutoAdmitLimits,
    },
    Queue {
        reason: String,
        limits: AutoAdmitLimits,
    },
    Block {
        reason: String,
    },
}

/// Same pressure bands Guard already uses — auto-admit never loosens them.
const MIN_AVAIL_PHYS_MB: f64 = 4096.0;
const MIN_COMMIT_HEADROOM_MB: f64 = 6144.0;
const MIN_DISK_FREE_GB: f64 = 20.0;
const HEAVY_SOURCE_BYTES: u64 = 8 * 1024 * 1024 * 1024;
const LONG_SOURCE_SEC: f64 = 3600.0;

pub fn customer_auto_admit_env_enabled() -> bool {
    std::env::var(CUSTOMER_AUTO_ADMIT_ENV)
        .map(|v| v.trim() == "1")
        .unwrap_or(false)
}

pub fn profile_forbids_auto_admit(profile: Option<&str>) -> bool {
    let Some(raw) = profile.map(str::trim).filter(|s| !s.is_empty()) else {
        return false;
    };
    let lower = raw.to_ascii_lowercase();
    FROZEN_PROFILE_MARKERS
        .iter()
        .any(|marker| lower.contains(marker))
}

/// Pure evaluation — unit-testable offline. Does not call authorize APIs.
pub fn evaluate_customer_auto_admit(input: &AutoAdmitInput) -> AutoAdmitVerdict {
    if profile_forbids_auto_admit(input.tippy_profile.as_deref()) {
        return AutoAdmitVerdict::Block {
            reason: "Customer auto-admit is disabled for founder/acceptance/freeze profiles."
                .into(),
        };
    }
    if input.crash_recovery || input.emergency_active || input.restart_loop_blocked {
        return AutoAdmitVerdict::Block {
            reason: format!(
                "Tippy Guard lock active (crash_recovery={}, emergency={}, restart_loop={}).",
                input.crash_recovery, input.emergency_active, input.restart_loop_blocked
            ),
        };
    }
    if matches!(
        input.pressure_level.as_str(),
        "high" | "critical" | "telemetry_unavailable"
    ) {
        return AutoAdmitVerdict::Block {
            reason: format!(
                "Tippy Guard pressure is {} — intensive work stays blocked.",
                input.pressure_level
            ),
        };
    }
    if input.avail_phys_mb < MIN_AVAIL_PHYS_MB {
        return AutoAdmitVerdict::Block {
            reason: format!(
                "Not enough free physical memory ({:.0} MB < {:.0} MB required).",
                input.avail_phys_mb, MIN_AVAIL_PHYS_MB
            ),
        };
    }
    if input.commit_headroom_mb < MIN_COMMIT_HEADROOM_MB {
        return AutoAdmitVerdict::Block {
            reason: format!(
                "Not enough commit headroom ({:.0} MB < {:.0} MB required).",
                input.commit_headroom_mb, MIN_COMMIT_HEADROOM_MB
            ),
        };
    }
    if input.disk_free_gb < MIN_DISK_FREE_GB {
        return AutoAdmitVerdict::Block {
            reason: format!(
                "Not enough free disk ({:.1} GB < {:.0} GB required).",
                input.disk_free_gb, MIN_DISK_FREE_GB
            ),
        };
    }

    let long_or_heavy = input.source_duration_sec >= LONG_SOURCE_SEC
        || input.source_bytes >= HEAVY_SOURCE_BYTES;
    let limits = AutoAdmitLimits {
        window_sec: if long_or_heavy { 45 } else { 45 },
        max_workers: if long_or_heavy { 1 } else { 2 },
        queue_behind_obs: true,
    };

    if input.active_intensive_jobs > 0 {
        return AutoAdmitVerdict::Queue {
            reason: format!(
                "Another intensive job is active ({}). Tippy will queue until it finishes or is paused.",
                input.active_intensive_jobs
            ),
            limits,
        };
    }

    if input.pressure_level == "elevated" {
        return AutoAdmitVerdict::Queue {
            reason: "Host pressure is elevated. Tippy queues intensive work until pressure returns to normal."
                .into(),
            limits: AutoAdmitLimits {
                max_workers: 1,
                ..limits
            },
        };
    }

    if long_or_heavy && !input.has_checkpoint {
        // Still admitable, but prefer bounded workers + clear messaging.
        return AutoAdmitVerdict::Admit {
            reason: "Resources look healthy for a bounded long-form run (single worker, 45s windows)."
                .into(),
            limits: AutoAdmitLimits {
                max_workers: 1,
                ..limits
            },
        };
    }

    if input.has_checkpoint {
        return AutoAdmitVerdict::Admit {
            reason: "Resources healthy and a checkpoint is available — Tippy can resume without repeating completed windows."
                .into(),
            limits,
        };
    }

    AutoAdmitVerdict::Admit {
        reason: "Resources look healthy for bounded Tippy intelligence.".into(),
        limits,
    }
}

/// Gated entry: env must be on AND profile must not be frozen. Still returns
/// evaluation only — caller must run existing `authorize_canonical_session`
/// / `admit_media_spawn` afterward (thresholds unchanged).
pub fn try_customer_auto_admit(input: &AutoAdmitInput) -> Result<AutoAdmitVerdict, String> {
    if !customer_auto_admit_env_enabled() {
        return Err(
            "Customer auto-admit is gated off (set TIPPY_GUARD_CUSTOMER_AUTO_ADMIT=1 only for customer-path tests)."
                .into(),
        );
    }
    if profile_forbids_auto_admit(input.tippy_profile.as_deref()) {
        return Err(
            "Customer auto-admit refused: founder/acceptance/freeze profile.".into(),
        );
    }
    Ok(evaluate_customer_auto_admit(input))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn healthy() -> AutoAdmitInput {
        AutoAdmitInput {
            avail_phys_mb: 12_000.0,
            commit_headroom_mb: 16_000.0,
            gpu_free_mb: Some(4_000.0),
            disk_free_gb: 80.0,
            source_duration_sec: 3600.0,
            source_bytes: 15_000_000_000,
            active_intensive_jobs: 0,
            has_checkpoint: false,
            pressure_level: "normal".into(),
            crash_recovery: false,
            emergency_active: false,
            restart_loop_blocked: false,
            tippy_profile: Some("customer".into()),
        }
    }

    #[test]
    fn founder_profile_always_blocks() {
        let mut input = healthy();
        input.tippy_profile = Some("founder-df86e12min".into());
        assert!(matches!(
            evaluate_customer_auto_admit(&input),
            AutoAdmitVerdict::Block { .. }
        ));
    }

    #[test]
    fn high_pressure_blocks_without_weakening() {
        let mut input = healthy();
        input.pressure_level = "high".into();
        match evaluate_customer_auto_admit(&input) {
            AutoAdmitVerdict::Block { reason } => {
                assert!(reason.contains("pressure"));
            }
            other => panic!("expected Block, got {other:?}"),
        }
    }

    #[test]
    fn active_job_queues() {
        let mut input = healthy();
        input.active_intensive_jobs = 1;
        assert!(matches!(
            evaluate_customer_auto_admit(&input),
            AutoAdmitVerdict::Queue { .. }
        ));
    }

    #[test]
    fn healthy_admits_with_bounded_limits() {
        match evaluate_customer_auto_admit(&healthy()) {
            AutoAdmitVerdict::Admit { limits, .. } => {
                assert_eq!(limits.window_sec, 45);
                assert_eq!(limits.max_workers, 1);
                assert!(limits.queue_behind_obs);
            }
            other => panic!("expected Admit, got {other:?}"),
        }
    }

    #[test]
    fn gate_off_without_env() {
        std::env::remove_var(CUSTOMER_AUTO_ADMIT_ENV);
        let err = try_customer_auto_admit(&healthy()).unwrap_err();
        assert!(err.contains("gated off"));
    }

    #[test]
    fn low_ram_blocks() {
        let mut input = healthy();
        input.avail_phys_mb = 2000.0;
        assert!(matches!(
            evaluate_customer_auto_admit(&input),
            AutoAdmitVerdict::Block { .. }
        ));
    }
}
