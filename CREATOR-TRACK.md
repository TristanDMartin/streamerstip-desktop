# Separate creator workstream

Keep the founder executable and projects intact. Preserve tested fast seeking, paginated browsing and single-player cleanup, distinct results, both export layouts, Library access and restart persistence. Record founder friction by action, reproducible steps, expected outcome and evidence. No new usability changes accepted in this round.

Proposed offline contracts, with no connection or publishing privileges

| Entry | Draft behavior | Failure check |
| --- | --- | --- |
| Twitch Clips | Bind clip ID, channel, rights and source interval | Refuse missing rights and collapse repeated IDs |
| OBS | Map recording session and marker time to source time | Ignore stale markers and preserve recording controls |
| Tippy Chatbot | Attach timestamped suggestions to review queue | Reject untrusted commands and duplicate messages |
| StreamReady | Link an approved revision to a content calendar draft | Invalidate readiness after any edit |
| Mobile approval | Show thumbnail, caption, destination and revision digest | Reject expired, replayed or wrong-account decisions |

Suggested state flow is draft, review, approved revision, scheduled draft. Rejection returns to draft. Approval binds creator, destination, revision and expiry. Any change requires fresh review. No external action follows from a draft or local approval.
