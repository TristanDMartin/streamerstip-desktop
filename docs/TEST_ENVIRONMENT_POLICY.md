# Tippy Desktop — Test Environment Policy

**Status:** Binding engineering rules (Dec 6, 2026). Release remains **CRITICAL NO-GO** until separately cleared.  
**Related:** `WINDOWS_BUILD_AND_DEVICE_TEST.md`, `WINDOWS_RECOVERY_DIAGNOSTICS.md`, hard-error incident (agent store).

## Permanent rules

1. **Never intentionally exhaust the founder’s Gaming PC** (commit, RAM, pagefile, GPU, or crash injection).
2. **Never contaminate the creator’s workspace** with test fixtures, recovery seeds, evidence caches, or harness `TIPPY_DATA_DIR` trees under Founder / daily Preview paths.
3. **Never report an isolated component “working” until it is wired into the actual application path** (Browse Files → Guard → canonical job → providers) and measured there.
4. **Never repeat expensive processing when existing evidence suffices.**
5. The **+35.6 GB commit spike remains UNRESOLVED** — do not label it fixed.
6. Preserve Tippy Guard protections and ceilings (including file+8GB import gate until proven otherwise).
7. **PowerShell live FP10 acceptance harness is RETIRED** (founder Option 2, Dec 6 2026). Do not use `Invoke-TippyFp10Acceptance.ps1 -Mode live` or `tippy-synth-alloc/fp10/fp10-full-provider-10m.ps1` for live acceptance. Live readiness is Tippy Studio native Guard telemetry, job lifecycle, and Job Object assign path only. Offline `-Mode offline` + `Test-TippyFp10Acceptance.ps1` / `Test-TippyFp10Harness.ps1` remain CI regressions only.
8. **Windows Task Manager** (and Resource Monitor) is an **independent manual observation layer** for humans during authorized runs — it does **not** replace Tippy Guard automated protection, Job Object limits, or fail-closed admission.

## Three environments

| Env | `TIPPY_TEST_ENV` | Host | Allowed | Forbidden |
| --- | --- | --- | --- | --- |
| **(a) Gaming PC** | `founder_acceptance` (or unset for manual UI) | Founder’s machine | Normal use, UI/editing verification, **authorized** processing only | Intentional exhaustion, JO allocator stress, crash injection, large sparse/fake commit probes |
| **(b) Isolated VM** | `isolated_vm` + confirm token | Dedicated VM (not provisioned until founder confirms) | Memory ceiling enforcement, crash recovery, worker termination, simulated exhaustion, child/grandchild containment | Using Founder `TIPPY_DATA_DIR`; unpaid cloud GPU farms without approval |
| **(c) CI** | `ci` (set by Actions) | GitHub Actions Win/macOS/Linux | Unit/integration, security scans, regression, parser/Guard unit tests | Live multi-GB media, real GPU model loads, host exhaustion |

Destructive scripts **must** call `scripts/windows/Require-TippyTestEnvironment.ps1` → `Assert-TippyDestructiveTestAllowed` (fail-closed). Bypass env vars are ignored.

Destructive gate requires **all** of: non-Gaming identity, verified hypervisor attestation, short-lived **host-written** auth token under the sandbox (`TIPPY_ISOLATED_AUTH_PATH`), and sandbox-path checks (`TIPPY_ISOLATED_SANDBOX` + `TIPPY_DATA_DIR`). Env-only confirms are not sufficient. Unit tests: `scripts/windows/Test-TippyDestructiveGate.ps1`.

**Host inventory (Dec 6, 2026):** no suitable non-Gaming Windows Hyper-V host is available in Cursor self-hosted workers (Gaming + MacBook Pro only). Do not provision a destructive guest on Gaming.

## Workspace separation (paths)

| Purpose | Path (proposal) |
| --- | --- |
| Founder daily / Keep-Paused | `%LOCALAPPDATA%\Tippy Studio Founder*` — **never** used by harnesses |
| Acceptance Preview (authorized only) | `%LOCALAPPDATA%\Tippy Studio Preview <named>` with unique `TIPPY_DATA_DIR` per run; purge test dirs after report |
| Isolated VM sandbox | `D:\tippy-test-sandbox\` (or VM-local) — media, jobs, caches, recovery records **only** here |
| Shared fixtures (read-only) | `E:\Tippy-Test-Media\` (or VM mirror) — **copy into sandbox**; do not write caches into Founder dirs |
| Agent evidence | Cursor agent store `media/` + `internal/` — not Preview LocalAppData |

## GPU vs VM vs CI

| Work | Where |
| --- | --- |
| Faster Whisper / RapidOCR CPU paths, parser/Guard unit tests, JO **query** + scaled soft-ceiling kills | CI or Isolated VM |
| SigLIP / Qwen temporal / YuNet+OpenCV with real models, NVENC encode, VRAM pressure | **Real GPU hardware** (isolated lab PC or GPU VM — **not** founder Gaming PC for exhaustion) |
| UI Browse Files acceptance (short fixtures) | Gaming PC **only** when founder-authorized; no stress scripts |

## Do not provision

No VM is created or launched until the founder confirms this plan. No new paid cloud subscriptions.

## Original incident

Hard-error popups of Dec 6, 2026 correlated with **powershell Job Object allocator tests** on the Gaming PC (`STATUS_STACK_OVERFLOW` / pagefile FailFast). That class of test is banned on env (a) going forward.
