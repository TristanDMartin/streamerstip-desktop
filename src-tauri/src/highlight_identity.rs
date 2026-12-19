//! Unified highlight identity for ingest and moment mapping.
//! Distant repeats collapse only with content evidence, never generic titles.

use crate::scanner_library::ScannerEncounter;

const NEAR_WINDOW_SEC: f64 = 0.35;
const CROSS_WINDOW_GAP_SEC: f64 = 1.2;
const DURATION_SIMILARITY: f64 = 0.82;
const SEQUENCE_SIMILARITY: f64 = 0.9;

fn normalize_text(value: &str) -> String {
    value
        .chars()
        .map(|ch| {
            if ch.is_alphanumeric() || ch.is_whitespace() {
                ch.to_ascii_lowercase()
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn is_generic_text(value: &str) -> bool {
    let text = value.trim().to_ascii_lowercase();
    text.is_empty()
        || text.contains("eligible without speech")
        || text.contains("significant visual change")
        || text.contains("speech alone does not")
        || text.starts_with("encounter at ")
}

fn creator_text(row: &ScannerEncounter) -> String {
    for value in [
        row.title.as_deref(),
        row.why_worth_clipping.as_deref(),
        row.description.as_deref(),
        Some(row.reason.as_str()),
    ] {
        if let Some(text) = value {
            if !is_generic_text(text) {
                return text.trim().to_string();
            }
        }
    }
    String::new()
}

fn duration(row: &ScannerEncounter) -> f64 {
    (row.end_sec - row.start_sec).max(0.0)
}

fn similar_duration(left: &ScannerEncounter, right: &ScannerEncounter) -> bool {
    let longer = duration(left).max(duration(right));
    longer > 0.0 && duration(left).min(duration(right)) / longer >= DURATION_SIMILARITY
}

fn overlap(left: &ScannerEncounter, right: &ScannerEncounter) -> f64 {
    (left.end_sec.min(right.end_sec) - left.start_sec.max(right.start_sec)).max(0.0)
}

fn gap(left: &ScannerEncounter, right: &ScannerEncounter) -> f64 {
    if left.end_sec <= right.start_sec {
        right.start_sec - left.end_sec
    } else if right.end_sec <= left.start_sec {
        left.start_sec - right.end_sec
    } else {
        0.0
    }
}

fn sequence(row: &ScannerEncounter) -> Vec<String> {
    row.evidence_timeline
        .iter()
        .filter(|point| {
            let kind = point.kind.to_ascii_lowercase();
            kind.contains("frame")
                || kind.contains("hash")
                || kind.contains("embed")
                || kind.contains("visual")
        })
        .map(|point| point.text.trim().to_string())
        .filter(|value| value.len() > 1)
        .collect()
}

fn is_hex_hash(value: &str) -> bool {
    !value.is_empty() && value.chars().all(|ch| ch.is_ascii_hexdigit())
}

fn hash_similarity(left: &str, right: &str) -> f64 {
    if left.is_empty() || right.is_empty() {
        return 0.0;
    }
    if normalize_text(left) == normalize_text(right) {
        return 1.0;
    }
    if is_hex_hash(left) && is_hex_hash(right) && left.len() == right.len() {
        let bits = (left.len() * 4) as f64;
        let diff = left
            .chars()
            .zip(right.chars())
            .map(|(a, b)| {
                let xor = a.to_digit(16).unwrap_or(0) as u8 ^ b.to_digit(16).unwrap_or(0) as u8;
                xor.count_ones()
            })
            .sum::<u32>() as f64;
        return if bits == 0.0 { 0.0 } else { 1.0 - diff / bits };
    }
    0.0
}

fn sequence_motion(values: &[String]) -> f64 {
    if values.len() < 2 {
        return 0.0;
    }
    let total: f64 = values
        .windows(2)
        .map(|pair| 1.0 - hash_similarity(&pair[0], &pair[1]))
        .sum();
    total / (values.len() - 1) as f64
}

fn sequence_similarity(left: &[String], right: &[String]) -> f64 {
    if left.is_empty() || right.is_empty() {
        return 0.0;
    }
    let length = left.len().max(right.len()) as f64;
    let shared = left
        .iter()
        .zip(right.iter())
        .map(|(a, b)| hash_similarity(a, b))
        .sum::<f64>();
    shared / length
}

fn transcript_similarity(left: &ScannerEncounter, right: &ScannerEncounter) -> f64 {
    let a = normalize_text(left.description.as_deref().unwrap_or(""));
    let b = normalize_text(right.description.as_deref().unwrap_or(""));
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    if a == b {
        return 1.0;
    }
    let left_tokens: Vec<&str> = a.split_whitespace().filter(|token| token.len() > 2).collect();
    let right_tokens: Vec<&str> = b.split_whitespace().filter(|token| token.len() > 2).collect();
    if left_tokens.is_empty() || right_tokens.is_empty() {
        return 0.0;
    }
    let shared = left_tokens
        .iter()
        .filter(|token| right_tokens.iter().any(|other| other == *token))
        .count();
    let denom = left_tokens.len() + right_tokens.len() - shared;
    if denom == 0 {
        0.0
    } else {
        shared as f64 / denom as f64
    }
}

fn distinct_creator_events(left: &ScannerEncounter, right: &ScannerEncounter) -> bool {
    let a = creator_text(left);
    let b = creator_text(right);
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if normalize_text(&a) == normalize_text(&b) {
        return false;
    }
    let frames = sequence_similarity(&sequence(left), &sequence(right));
    frames < SEQUENCE_SIMILARITY
}

fn content_evidence(left: &ScannerEncounter, right: &ScannerEncounter) -> bool {
    let left_frames = sequence(left);
    let right_frames = sequence(right);
    let frames = sequence_similarity(&left_frames, &right_frames);
    let motion_ok = (sequence_motion(&left_frames) - sequence_motion(&right_frames)).abs() <= 0.25;
    if frames >= SEQUENCE_SIMILARITY && motion_ok && sequence_motion(&left_frames) >= 0.08 {
        return true;
    }
    let speech = transcript_similarity(left, right);
    speech >= 0.72 && similar_duration(left, right) && frames >= 0.75 && motion_ok
}

pub fn same_highlight_event(left: &ScannerEncounter, right: &ScannerEncounter) -> bool {
    if left.id == right.id {
        return true;
    }
    let near = (left.start_sec - right.start_sec).abs() <= NEAR_WINDOW_SEC
        && (left.end_sec - right.end_sec).abs() <= NEAR_WINDOW_SEC;
    if near && !distinct_creator_events(left, right) {
        return true;
    }
    let shared = overlap(left, right);
    if shared > 0.0 {
        let smaller = duration(left).min(duration(right)).max(0.001);
        let contained = shared / smaller >= 0.85;
        if contained
            && (!distinct_creator_events(left, right)
                || is_generic_text(&creator_text(left))
                || is_generic_text(&creator_text(right)))
        {
            return true;
        }
        return content_evidence(left, right) && !distinct_creator_events(left, right);
    }
    let distance = gap(left, right);
    if distance > 0.0
        && distance <= CROSS_WINDOW_GAP_SEC
        && similar_duration(left, right)
        && content_evidence(left, right)
        && !distinct_creator_events(left, right)
    {
        return true;
    }
    distance > CROSS_WINDOW_GAP_SEC
        && similar_duration(left, right)
        && content_evidence(left, right)
}

pub fn representative_score(row: &ScannerEncounter) -> f64 {
    let confidence = row.confidence.unwrap_or(0.5).clamp(0.0, 1.0);
    let outcome = match row.outcome.as_str() {
        "recommended" => 0.8,
        "needs-review" => 0.3,
        _ => 0.0,
    };
    confidence * 4.0 + outcome
}

pub fn strongest_encounter<'a>(rows: &'a [ScannerEncounter]) -> Option<&'a ScannerEncounter> {
    rows.iter().max_by(|left, right| {
        representative_score(left)
            .partial_cmp(&representative_score(right))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| right.id.cmp(&left.id))
    })
}

pub fn consolidate_encounters(rows: &[ScannerEncounter]) -> Vec<ScannerEncounter> {
    let mut remaining: Vec<ScannerEncounter> = rows.to_vec();
    let mut kept = Vec::new();
    while let Some(seed) = remaining.first().cloned() {
        remaining.remove(0);
        let mut group = vec![seed];
        remaining.retain(|row| {
            if group.iter().any(|member| same_highlight_event(member, row)) {
                group.push(row.clone());
                false
            } else {
                true
            }
        });
        if let Some(best) = strongest_encounter(&group) {
            kept.push(best.clone());
        }
    }
    kept.sort_by(|left, right| {
        left.start_sec
            .partial_cmp(&right.start_sec)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    kept
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scanner_library::EvidencePoint;

    fn row(
        id: &str,
        start: f64,
        end: f64,
        title: &str,
        frames: &[&str],
    ) -> ScannerEncounter {
        ScannerEncounter {
            id: id.into(),
            start_sec: start,
            end_sec: end,
            outcome: "recommended".into(),
            editorial_policy_version: Some(2),
            historical_reason: None,
            reason: "fixture".into(),
            title: Some(title.into()),
            description: Some(title.into()),
            why_worth_clipping: None,
            confidence: Some(0.8),
            path: None,
            editorial: None,
            job_dir: None,
            audio_track: None,
            thumbnail_path: None,
            evidence_timeline: frames
                .iter()
                .enumerate()
                .map(|(index, text)| EvidencePoint {
                    at_sec: start + index as f64,
                    kind: "frame".into(),
                    text: (*text).into(),
                })
                .collect(),
            evidence: None,
            diagnosis: None,
        }
    }

    #[test]
    fn identical_footage_at_distant_timestamps_collapses() {
        let left = row("a", 164.0, 174.0, "Door opens", &["f1", "f2", "f3"]);
        let right = row("b", 1390.0, 1400.0, "Door opens", &["f1", "f2", "f3"]);
        assert!(same_highlight_event(&left, &right));
        assert_eq!(consolidate_encounters(&[left, right]).len(), 1);
    }

    #[test]
    fn distinct_nearby_events_with_similar_scenery_stay() {
        let left = row("a", 10.0, 20.0, "Door opens", &["hall", "door", "open"]);
        let right = row("b", 21.0, 31.0, "Chest loot", &["hall", "chest", "loot"]);
        assert!(!same_highlight_event(&left, &right));
        assert_eq!(consolidate_encounters(&[left, right]).len(), 2);
    }

    #[test]
    fn repeated_dialogue_with_different_frames_stays() {
        let mut left = row("kill-a", 40.0, 50.0, "Nice shot", &["map", "peek", "kill"]);
        let mut right = row("kill-b", 90.0, 100.0, "Nice shot", &["map", "rotate", "miss"]);
        left.description = Some("Nice shot".into());
        right.description = Some("Nice shot".into());
        assert!(!same_highlight_event(&left, &right));
    }

    #[test]
    fn close_hex_hashes_collapse_resolution_variants() {
        let left = row(
            "res-1080",
            22.0,
            31.0,
            "Bridge hold",
            &["ffff0000aaaabbbb", "1111222233334444", "abcdabcdabcdabcd"],
        );
        let right = row(
            "res-720",
            640.0,
            649.0,
            "Bridge hold",
            &["fffe0000aaaabbbb", "1111222233334444", "abcdabcdabcdabce"],
        );
        assert!(same_highlight_event(&left, &right));
    }

    #[test]
    fn distant_resolution_mismatch_stays() {
        let left = row(
            "res-a",
            22.0,
            31.0,
            "Bridge hold",
            &["ffff0000aaaabbbb", "1111222233334444", "abcdabcdabcdabcd"],
        );
        let right = row(
            "res-b",
            640.0,
            649.0,
            "Bridge hold",
            &["0000ffff55554444", "9999888877776666", "1234123412341234"],
        );
        assert!(!same_highlight_event(&left, &right));
    }

    #[test]
    fn hud_text_alone_does_not_collapse_distant_events() {
        let mut left = row("hud-a", 12.0, 22.0, "Round start", &[]);
        let mut right = row("hud-b", 80.0, 90.0, "Round start", &[]);
        left.evidence_timeline = vec![EvidencePoint {
            at_sec: 12.0,
            kind: "Screen text".into(),
            text: "HEALTH 100".into(),
        }];
        right.evidence_timeline = left.evidence_timeline.clone();
        assert!(!same_highlight_event(&left, &right));
    }
}
