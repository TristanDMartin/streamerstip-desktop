# 30 / 60 minute technical acceptance checklist

**Purpose:** technical scalability only (repeated gameplay tiles).  
**Not** editorial intelligence proof. **Not** the 35GB recording. **No FP10.**

## Fixtures

| Id | Path | Duration | Size | SHA256 |
|----|------|----------|------|--------|
| longform-30min | `E:\Tippy-Test-Media\t3-fixtures\longform-progressive\longform-30min.mp4` | ~1802.9 s | 7 927 673 491 | `DF534F28…603B8E` |
| longform-60min | `E:\Tippy-Test-Media\t3-fixtures\longform-progressive\longform-60min.mp4` | ~3605.7 s | 15 855 345 589 | `7867061A…CA9304` |

Build: ffmpeg concat `-c copy` from `reaction-5min.mp4` (6× / 12×).

## Required coverage (after GO)

1. Accurate duration shown  
2. Full-duration playback  
3. Fast seek  
4. Complete sequential AI (bounded windows)  
5. Checkpointing after each window  
6. Cancel / resume  
7. Stage-level recovery (no re-OCR completed windows)  
8. Stable memory / commit (no 35GB bind)  
9. Cross-window dedupe  
10. Manual trim  
11. H + V exports  
12. Dynamic captions  
13. Library registration  
14. Clean shutdown  

## Candidate build

- Branch: `cursor/unified-longform-candidate-cc9c`  
- Launcher: `scripts/windows/launch-unified-longform-candidate.ps1` (`TIPPY_DATA_DIR` set)  
- Frozen founder exe `5E656414…` **untouched** until this candidate passes  

## Guard

- Dev session auth still required for intensive runs  
- Customer auto-admit (`TIPPY_GUARD_CUSTOMER_AUTO_ADMIT=1`) gated **off** for candidate/founder profiles  
