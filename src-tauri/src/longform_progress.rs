//! Parse tippy-vod-scanner long-form progress stderr for Guard visibility.

use serde::Deserialize;

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LongformProgressEvent {
    Admission {
        decision: LongformAdmissionDecision,
    },
    Resumed {
        #[serde(rename = "lastCompletedIndex")]
        last_completed_index: i32,
        remaining: u32,
    },
    WindowStart {
        index: u32,
        total: u32,
    },
    Provider {
        #[serde(rename = "windowIndex")]
        window_index: u32,
        provider: LongformProvider,
    },
    WindowComplete {
        index: u32,
        total: u32,
        #[serde(rename = "candidateCount")]
        candidate_count: Option<u32>,
    },
    Cancelled {
        #[serde(rename = "lastCompletedIndex")]
        last_completed_index: i32,
    },
    Complete {
        #[serde(rename = "windowCount")]
        window_count: u32,
        #[serde(rename = "highlightCount")]
        highlight_count: u32,
    },
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LongformAdmissionDecision {
    pub level: String,
    pub pause_intensive: bool,
    pub allow_intensive_resume: bool,
    pub reasons: Vec<String>,
    pub emergency_stop: bool,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct LongformProvider {
    pub name: String,
    pub state: String,
    #[serde(rename = "durationMs")]
    pub duration_ms: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct LongformVisibilityUpdate {
    pub provider: Option<String>,
    pub stage: Option<String>,
    pub windows_completed: Option<u32>,
    pub windows_total: Option<u32>,
    pub checkpoint: Option<String>,
    pub admission_denied: bool,
}

/// Strip `progress ` prefix if present, then parse `longform {...}`.
pub fn parse_longform_progress_line(line: &str) -> Option<LongformProgressEvent> {
    let trimmed = line.trim();
    let payload = if let Some(rest) = trimmed.strip_prefix("progress longform ") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("longform ") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("progress ") {
        let rest = rest.trim_start();
        rest.strip_prefix("longform ")?
    } else {
        return None;
    };
    serde_json::from_str(payload).ok()
}

pub fn visibility_from_longform_event(event: &LongformProgressEvent) -> LongformVisibilityUpdate {
    match event {
        LongformProgressEvent::Admission { decision } => {
            let denied = decision.pause_intensive || decision.emergency_stop;
            LongformVisibilityUpdate {
                stage: Some(if denied {
                    format!(
                        "Guard refused long-form analysis ({}: {})",
                        decision.level,
                        decision.reasons.join(",")
                    )
                } else {
                    format!("Long-form analysis admitted ({})", decision.level)
                }),
                admission_denied: denied,
                checkpoint: denied.then(|| "admission_denied".into()),
                ..LongformVisibilityUpdate::default()
            }
        }
        LongformProgressEvent::Resumed {
            last_completed_index,
            remaining,
        } => {
            let completed = if *last_completed_index < 0 {
                0
            } else {
                *last_completed_index as u32 + 1
            };
            LongformVisibilityUpdate {
                stage: Some(format!(
                    "Resuming long-form after window {}; {} remaining",
                    completed, remaining
                )),
                windows_completed: Some(completed),
                checkpoint: Some(format!("resumed:{completed}")),
                ..LongformVisibilityUpdate::default()
            }
        }
        LongformProgressEvent::WindowStart { index, total } => LongformVisibilityUpdate {
            stage: Some(format!("Analyzing window {} of {}", index + 1, total)),
            windows_completed: Some(*index),
            windows_total: Some(*total),
            checkpoint: Some(format!("window_start:{}:{}", index + 1, total)),
            ..LongformVisibilityUpdate::default()
        },
        LongformProgressEvent::Provider {
            window_index,
            provider,
        } => LongformVisibilityUpdate {
            provider: Some(provider.name.clone()),
            stage: Some(format!(
                "Provider {} {} (window {})",
                provider.name,
                provider.state,
                window_index + 1
            )),
            windows_completed: Some(*window_index),
            ..LongformVisibilityUpdate::default()
        },
        LongformProgressEvent::WindowComplete { index, total, .. } => LongformVisibilityUpdate {
            stage: Some(format!("Window {} of {} complete", index + 1, total)),
            windows_completed: Some(index + 1),
            windows_total: Some(*total),
            checkpoint: Some(format!("window_complete:{}:{}", index + 1, total)),
            ..LongformVisibilityUpdate::default()
        },
        LongformProgressEvent::Cancelled {
            last_completed_index,
        } => {
            let completed = if *last_completed_index < 0 {
                0
            } else {
                *last_completed_index as u32 + 1
            };
            LongformVisibilityUpdate {
                stage: Some(format!(
                    "Long-form cancelled — resume from window {completed}"
                )),
                windows_completed: Some(completed),
                checkpoint: Some(format!("cancelled:{completed}")),
                ..LongformVisibilityUpdate::default()
            }
        }
        LongformProgressEvent::Complete {
            window_count,
            highlight_count,
        } => LongformVisibilityUpdate {
            stage: Some(format!(
                "Long-form complete ({} highlights)",
                highlight_count
            )),
            windows_completed: Some(*window_count),
            windows_total: Some(*window_count),
            checkpoint: Some("complete".into()),
            ..LongformVisibilityUpdate::default()
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_window_start_progress_line() {
        let line = r#"progress longform {"type":"window_start","index":1,"total":4,"window":{"index":1,"startSec":43,"endSec":88,"coreStartSec":45,"coreEndSec":88}}"#;
        let event = parse_longform_progress_line(line).expect("parse");
        assert_eq!(
            event,
            LongformProgressEvent::WindowStart {
                index: 1,
                total: 4
            }
        );
        let vis = visibility_from_longform_event(&event);
        assert_eq!(vis.windows_completed, Some(1));
        assert_eq!(vis.windows_total, Some(4));
        assert!(vis.stage.unwrap().contains("window 2 of 4"));
    }

    #[test]
    fn parses_provider_and_admission_deny() {
        let provider = parse_longform_progress_line(
            r#"progress longform {"type":"provider","windowIndex":0,"provider":{"name":"ocr","state":"ran","durationMs":12}}"#,
        )
        .unwrap();
        let vis = visibility_from_longform_event(&provider);
        assert_eq!(vis.provider.as_deref(), Some("ocr"));

        let denied = parse_longform_progress_line(
            r#"progress longform {"type":"admission","decision":{"level":"high","pauseIntensive":true,"allowIntensiveResume":false,"reasons":["resource_pressure"],"emergencyStop":false}}"#,
        )
        .unwrap();
        let vis = visibility_from_longform_event(&denied);
        assert!(vis.admission_denied);
        assert!(vis.stage.unwrap().contains("Guard refused"));
    }

    #[test]
    fn ignore_non_longform_progress() {
        assert!(parse_longform_progress_line("progress 45 Transcribing speech").is_none());
    }
}
