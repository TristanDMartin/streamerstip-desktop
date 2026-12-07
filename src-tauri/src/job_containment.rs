//! Job Object assign + limit read-back for Tippy workers (Windows).
//! Unknown / unverified containment is treated as unsafe.

use serde::Serialize;

/// Production ceilings — must match sidecar job configuration.
pub const EXPECT_PROCESS_LIMIT_BYTES: u64 = 8 * 1024 * 1024 * 1024;
pub const EXPECT_JOB_LIMIT_BYTES: u64 = 10 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JobContainmentReport {
    pub verified: bool,
    pub state: String,
    pub process_limit_bytes: Option<u64>,
    pub job_limit_bytes: Option<u64>,
    pub in_job: bool,
    pub note: String,
}

/// Pure limit check (offline-testable). Flags must include process+job memory bits.
pub fn evaluate_job_limits(
    process_limit_bytes: u64,
    job_limit_bytes: u64,
    has_process_mem_limit: bool,
    has_job_mem_limit: bool,
) -> Result<(), String> {
    if !has_process_mem_limit || !has_job_mem_limit {
        return Err("limits_flags_missing".into());
    }
    if process_limit_bytes != EXPECT_PROCESS_LIMIT_BYTES {
        return Err(format!(
            "process_limit_mismatch got={process_limit_bytes} expect={EXPECT_PROCESS_LIMIT_BYTES}"
        ));
    }
    if job_limit_bytes != EXPECT_JOB_LIMIT_BYTES {
        return Err(format!(
            "job_limit_mismatch got={job_limit_bytes} expect={EXPECT_JOB_LIMIT_BYTES}"
        ));
    }
    Ok(())
}

pub fn report_limits_ok(process_limit_bytes: u64, job_limit_bytes: u64) -> JobContainmentReport {
    JobContainmentReport {
        verified: true,
        state: "limits_ok".into(),
        process_limit_bytes: Some(process_limit_bytes),
        job_limit_bytes: Some(job_limit_bytes),
        in_job: true,
        note: "8GiB process / 10GiB job verified".into(),
    }
}

pub fn report_failed(state: &str, note: &str) -> JobContainmentReport {
    JobContainmentReport {
        verified: false,
        state: state.into(),
        process_limit_bytes: None,
        job_limit_bytes: None,
        in_job: false,
        note: note.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_expected_8_and_10_gib() {
        assert!(evaluate_job_limits(
            EXPECT_PROCESS_LIMIT_BYTES,
            EXPECT_JOB_LIMIT_BYTES,
            true,
            true
        )
        .is_ok());
    }

    #[test]
    fn rejects_incorrect_limits() {
        assert!(evaluate_job_limits(1, EXPECT_JOB_LIMIT_BYTES, true, true).is_err());
        assert!(evaluate_job_limits(EXPECT_PROCESS_LIMIT_BYTES, 1, true, true).is_err());
        assert!(evaluate_job_limits(
            EXPECT_PROCESS_LIMIT_BYTES,
            EXPECT_JOB_LIMIT_BYTES,
            false,
            true
        )
        .is_err());
    }

    #[test]
    fn failed_report_is_not_verified() {
        let r = report_failed("assign_failed", "AssignProcessToJobObject failed");
        assert!(!r.verified);
        assert_eq!(r.state, "assign_failed");
    }
}
