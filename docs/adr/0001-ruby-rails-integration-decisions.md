# ADR-0001: Ruby/Rails Integration Decisions & Implementation Readiness

- **Status:** Decisions Recorded (Owner-Revised) — **Implementation NOT Authorized**
- **Date:** 2027-01-02 (revised from 2027-01-01 proposal)
- **References:**
  - [ruby-rails-capability-integration.md](../architecture/ruby-rails-capability-integration.md)
  - [ruby-rails-mcp-capability-matrix.md](../architecture/ruby-rails-mcp-capability-matrix.md)
  - [ruby-rails-mcp-security-model.md](../architecture/ruby-rails-mcp-security-model.md)
  - [ruby-rails-quality-provider-contract.md](../architecture/ruby-rails-quality-provider-contract.md)
  - [ruby-rails-tui-experience.md](../architecture/ruby-rails-tui-experience.md)
  - [ruby-rails-integration-roadmap.md](../architecture/ruby-rails-integration-roadmap.md)

> **Authorization note:** This revision records the owner's positions on Decisions 1–6 plus the authoritative quality-baseline requirement. It **does not** authorize application implementation, MCP installation, repository migration, or Git operations. A separate explicit implementation authorization gate is required before starting P0–P8.

## Decision Summary Table

| Decision | Owner Position | Implementation Gate Impact |
|---|---|---|
| D1 — Canonical Rails Pack | **Approved with provenance checks** | Pin `agentic-rails-pack @ c033fc13`; verify dirty/untracked state & nested `stack-pack/` before archiving `8c65078c` |
| D2 — `rfe_rubycritic_report` classification | **Approved with enforced isolation** | Classify as `test_execution`; enforce `isolated_capabilities` and deny under `inspect` |
| D3 — Database MCP | **Revised: none enabled by default** | No DB MCP enabled by default; `devdb` remains a candidate pending source/security review & live `tools/list` |
| D4 — RSpec execution | **Revised: Nexum sandboxed execution by default** | Use Nexum sandboxed execution by default; `coatepec` remains optional pending review |
| D5 — `rubycritic-live` direct `opencode` fallback | **Approved conditional deprecation** | Keep opted-in legacy `local` backend temporarily; `FIX_PLAN_BACKEND=nexum` must verify 0 direct `opencode` spawns before deprecation |
| D6 — Embedded `src/supervisor/` | **Approved conditional deprecation after expanded parity tests** | Retain until `NexumRuntimeAdapter` passes all 9 live parity criteria against `nexum/src/host/server.ts` |
| Baseline Invariant — Quality baseline & ratchet | **Required** | Establish and verify one authoritative baseline & line-independent identity ratchet; reject dual baselines |

---

## Decision 1 — Canonical `agentic-rails-pack` Checkout & Provenance

- **Status:** Approved with provenance checks
- **Decision:** Designate `/home/nemesis/projects/nemesis-workspace/agentic-rails-pack` (`HEAD` `c033fc13`, 2027-01-01) as the sole canonical source of Ruby/Rails skills, router, `mcp/permissions.yml`, and `bin/mcp-server`, gated by provenance verification (pinned commit SHA, checksum, and clean-state check across all 3 local copies including nested `stack-pack/`).
- **Alternatives:**
  1. Use `/home/nemesis/projects/nemesis-workspace/agent-skills/agentic-rails-pack` (`8c65078c`, 2026-12-28).
  2. Maintain both checkouts with manual sync.
- **Technical rationale:** `c033fc13` is newer, contains `lib/ruby_agent_skills/rfe_discovery_adapter.rb` and the full `mcp_preflight/` suite, and passes manifest/skill checks cleanly. Keeping two roots guarantees silent drift.
- **Security implications:** The older `8c65078c` checkout explicitly removed a `PreToolUse` hook (`chore: remove PreToolUse hook so nothing blocks`). Pinning a single canonical path + verifying commit/checksum prevents downgraded guardrails from silently becoming active.
- **Compatibility implications:** Any consumer pointing at `agent-skills/agentic-rails-pack` or the nested `agentic-rails-pack/stack-pack/agentic-rails-pack` must be repointed to the canonical root (or symlinked after verifying no local divergence).
- **Reversal / migration strategy:** Archive (do not delete immediately) `agent-skills/agentic-rails-pack` after confirming no uncommitted work or unique branches exist; record canonical path and commit SHA in Nexum config so rollback is a single pinned-ref change.

---

## Decision 2 — Security Classification of `rfe_rubycritic_report`

- **Status:** Approved with enforced isolation
- **Decision:** Classify `rfe_rubycritic_report` as **`test_execution`**, requiring enforced isolated execution under `defaults.isolated_capabilities` and denied under the `inspect` profile. Do not relax to `metadata_read` merely because the tool returns a report.
- **Alternatives:**
  1. Classify as `metadata_read` (allowed automatically in `inspect`).
  2. Omit `rfe_rubycritic_report` from MCP entirely and run only via CLI.
- **Technical rationale:** Although the tool returns a normalized JSON report, it executes the local `rubycritic` binary (Reek/Flay/Flog) against repository files — that is code/tool execution, not pure snapshot reading like `rfe_get_feature_graph`.
- **Security implications:** Prevents an untrusted or read-only `inspect` session from invoking external Ruby analyzers on the host. Mirrors the existing classification proposed for `rfe_external_quality_report` and `rfe_rails_checks_report`.
- **Compatibility implications:** Callers running in `inspect` mode will receive a structured policy denial for `rfe_rubycritic_report` and must switch to the isolated `test` (or `maintenance`) profile to execute it.
- **Reversal / migration strategy:** If a future RFE release separates pure cached-report reading from live execution, split into two tools: cached read (`metadata_read`) and live run (`test_execution`).

---

## Decision 3 — Database MCP Provider Selection

- **Status:** Revised — Approved (No provider enabled by default)
- **Decision:** Enable **no database MCP provider by default**. Keep **`devdb`** strictly as a candidate for future per-project opt-in, subject to source/security review, live `tools/list` classification, disposable dev/test DB target, and read-only credentials via `credential:NAME`.
- **Alternatives:**
  1. Enable `devdb` by default in Rails workspaces (rejected: premature trust in unverified external execution provider).
  2. `postgres-mcp-pro` (broader Postgres tooling including `execute_sql`).
  3. `ruby-postgres-mcp-server` (Ruby-based Postgres MCP).
- **Technical rationale:** Default Rails inspection should rely on `rfe_*` graph/schema intelligence and checked-in `db/schema.rb` without opening live database access until explicitly needed and verified.
- **Security implications:** Eliminates ambient DB query/data-exposure risk (`application_data_read`) in default workspaces; enforces `defaults.production: deny` and `credential:NAME` indirection (`nexum/src/mcp/env.ts`) if opted in later.
- **Compatibility implications:** Projects requiring live DB inspection can explicitly opt into `devdb` (or `postgres-mcp-pro` for Postgres query-plan/admin work) under the `database_admin` profile — never both simultaneously.
- **Reversal / migration strategy:** Once `devdb` passes source review and live `tools/list` classification, promote it via an explicit profile opt-in without changing `ToolGateway` or capability contracts.

---

## Decision 4 — RSpec Execution Strategy

- **Status:** Revised — Approved (Nexum sandboxed execution by default)
- **Decision:** Use **Nexum sandboxed execution** (deterministic RSpec runner inside Nexum's isolated execution boundary) as the **default**. Keep **`coatepec`** strictly **optional** for focused warm-worker RSpec runs, pending source/security review and live `tools/list` classification.
- **Alternatives:**
  1. Enable `coatepec` by default (rejected: avoids premature dependency on an unverified external MCP sidecar).
  2. `ask-rails-harness-mcp` (broader Rails feedback including `run_command` shell, DB, logs, and tests).
  3. `ask-ruby-harness-mcp` (generic non-Rails Ruby harness).
- **Technical rationale:** Reuses Nexum's existing sandboxed execution and verification pipeline with zero extra MCP process surface by default, while leaving an upgrade path to `coatepec` if cold Rails boot latency proves measurable in P8 benchmarks.
- **Security implications:** Keeps test execution inside Nexum's audited, OS/container-isolated sandbox with `AbortSignal` cancellation; avoids bundling `ask-rails-harness-mcp`'s arbitrary `run_command` shell surface.
- **Compatibility implications:** Works uniformly for RSpec, Minitest, and non-Rails Ruby gems. Projects opting into `coatepec` must pass `test_execution` + isolated-profile review and must not enable overlapping wrappers simultaneously.
- **Reversal / migration strategy:** Enable `coatepec` per-project only after review and benchmark proof; Nexum's sandboxed execution remains the authoritative fallback.

---

## Decision 5 — Deprecation of `rubycritic-live` Direct `opencode` Subprocess

- **Status:** Approved conditional deprecation
- **Decision:** Deprecate `rubycritic-live/server/ai-review.js`'s direct `spawn('opencode', ...)` path **only after** `FIX_PLAN_BACKEND=nexum` is implemented and passes end-to-end integration tests confirming **0 direct `opencode` child processes spawned under the Nexum backend**. The explicitly opted-in legacy standalone backend (`FIX_PLAN_BACKEND=local`) may temporarily remain available during migration with deprecation warnings.
- **Alternatives:**
  1. Delete direct `opencode` invocation immediately.
  2. Keep direct `opencode` invocation permanently alongside Nexum.
- **Technical rationale:** Direct subprocess execution (`opencode-go/glm-5.3-flash`) bypasses Nexum's `ModelGateway`, dual-key routing, failover, cost/usage tracking, permission gates, and approval audit. However, removing it before Nexum remediation wiring exists would regress standalone `rubycritic-live` usage.
- **Security implications:** Closing the bypass centralizes prompt handling, secret isolation, credential scoping, and audit logs under Nexum.
- **Compatibility implications:** Introduce `FIX_PLAN_BACKEND=local|nexum` (keeping `local` temporarily only for standalone mode during migration), with clear deprecation warnings whenever `local` is used.
- **Reversal / migration strategy:** Flip `FIX_PLAN_BACKEND` back to `local` if Nexum remediation encounters a blocker during rollout; remove the `local` subprocess code path only after verification passes.

---

## Decision 6 — Deprecation of `agentic-tui` Embedded `src/supervisor/`

- **Status:** Approved conditional deprecation (expanded parity tests required)
- **Decision:** Keep `src/supervisor/` intact as-is and **deprecate it only after `NexumRuntimeAdapter` achieves test-verified parity across all 9 criteria in Section 3.6** against a live `nexum/src/host/server.ts` instance.
- **Alternatives:**
  1. Delete `src/supervisor/` immediately.
  2. Continue investing in both `src/supervisor/` and `nexum` indefinitely.
- **Technical rationale:** Maintaining two full orchestration runtimes splits engineering effort and creates drift, but premature deletion would remove working Postgres/Redis run history, goal chains, and `:7480` introspection before Nexum parity is proven.
- **Security implications:** Eliminating a second backend eventually reduces the audit surface (one policy engine, one sandbox, one approval store).
- **Compatibility implications:** Existing `agent-tui supervisor *` commands and `SupervisorPanel.tsx` remain functional until every parity criterion below passes.
- **Reversal / migration strategy:** Gate deprecation on the parity checklist in Section 3.6; retain read-only migration tooling for existing supervisor run history if needed.

---

## Implementation-Readiness Verification Checklist

### 3.1 Complete Classification Plan for All 23 Live `rfe_*` Tools
- **Verified count:** `rails-flow-explorer` v0.12.1 (`packages/mcp-server/src/tools.ts`) registers **23** tools. `agentic-rails-pack/mcp/permissions.yml` currently classifies **13**.
- **10 missing tools (must remain `deny` until explicitly added & reviewed):**

| Missing Tool | Proposed Capability | Profile Allow | Profile Approve | Notes |
|---|---|---|---|---|
| `rfe_dependency_cycles` | `metadata_read` | `inspect`/`test`/`maintenance` | — | Static SCC graph read |
| `rfe_solid_audit` | `metadata_read` | `inspect`/`test`/`maintenance` | — | SRP + DIP heuristic only |
| `rfe_design_patterns` | `metadata_read` | `inspect`/`test`/`maintenance` | — | Static pattern detection |
| `rfe_dead_code` | `metadata_read` | `inspect`/`test`/`maintenance` | — | Heuristic unused detection |
| `rfe_complexity_report` | `metadata_read` | `inspect`/`test`/`maintenance` | — | Static hotspot metrics |
| `rfe_quality_gate` | `metadata_read` | `inspect`/`test`/`maintenance` | — | Read-only scoped gate (external tools remain opt-in) |
| `rfe_test_quality` | `metadata_read` | `inspect`/`test`/`maintenance` | — | Static test-to-code analysis |
| `rfe_rubycritic_report` | `test_execution` | `test` (isolated) | `maintenance` | Executes local `rubycritic` binary (Decision 2) |
| `rfe_external_quality_report` | `test_execution` | `test` (isolated) | `maintenance` | Runs opt-in RuboCop/Brakeman/bundler-audit |
| `rfe_rails_checks_report` | `test_execution` | `test` (isolated) | `maintenance` | Runs RSpec/Minitest/SimpleCov/Zeitwerk/migrations |

- **Blocker:** Must update `agentic-rails-pack/mcp/permissions.yml` **and** `skills/agent-workflow/references/ruby-rails-mcp-tools.md` ("Thirteen" → "23"), and add a live `tools/list` drift test before enabling RFE in production profiles.

### 3.2 Unknown Tools Fail Closed
- Verified: `agentic-rails-pack/mcp/permissions.yml` sets `defaults.unknown_tool: deny` and `defaults.production: deny`.
- **Blocker:** Nexum must enforce the same fail-closed rule per exact `(server, tool)` pair — never broadly allow an entire MCP server to work around missing entries.

### 3.3 Duplicate Rails Pack Checkout Canonicalization Plan
- Checkouts found locally:
  1. `/home/nemesis/projects/nemesis-workspace/agentic-rails-pack` (`c033fc13`, 2027-01-01) — **owner-approved canonical, pending provenance verification**
  2. `/home/nemesis/projects/nemesis-workspace/agent-skills/agentic-rails-pack` (`8c65078c`, 2026-12-28) — **stale, `PreToolUse` hook removed**
  3. `/home/nemesis/projects/nemesis-workspace/agentic-rails-pack/stack-pack/agentic-rails-pack` — nested copy to verify during P0
- **Steps (post-approval):** inspect dirty/untracked state in all 3 copies → record canonical path + SHA in config → archive non-canonical copies → add preflight check rejecting non-canonical roots.

### 3.4 Nexum Trust-Default Migration Strategy
- Verified: `nexum/src/mcp/trust.ts` defaults `defaultTrust: "trusted"` for backward compatibility.
- **Migration (post-approval):**
  1. Add explicit Ruby/Rails profile policy setting `defaultTrust: "ask"`, `unknown_tool: deny`, and `credential:NAME` indirection (`src/mcp/env.ts`).
  2. Pin trusted local servers (`agentic-rails-pack`, `rails-flow-explorer`) by canonical path + fingerprint.
  3. Emit warning logs on any legacy config relying on implicit `defaultTrust: "trusted"`.
  4. Flip global default to `"ask"` in a later major/reviewed change once existing configs are migrated.

### 3.5 Unambiguous Authoritative Quality Baseline & Ratchet
- **Verified overlap:** `rails-flow-explorer` (`rfe_rubycritic_report` + `rfe_quality_gate`) vs `rubycritic-live` (`server/index.js:295` + `server/baseline.js`).
- **Required owner invariant:**
  1. **Single authoritative baseline & ratchet:** `rails-flow-explorer` (`rfe_quality_gate` with `baselinePath` and `changedOnly`) is the **sole authoritative** runner, baseline, and gate.
  2. **Canonical matching mode:** Line-independent identity counting (`ratchetByIdentity` semantics) takes precedence over legacy fingerprint sets so shifting lines does not trigger false regressions.
  3. **Workbench consumption only:** `rubycritic-live` consumes RFE's `CanonicalQualityReport` JSON/SARIF via `QUALITY_REPORT_SOURCE=external`; it must not maintain an independent competing baseline in CI/verification gates.
  4. **Verification requirement:** Before marking P4 complete, add a contract test proving identical finding counts, `baseline.suppressed` counts, and pass/fail verdict between RFE's gate output and `rubycritic-live`'s external-report view.
  5. **Baseline write authority:** Updating the authoritative baseline requires explicit human review and a versioned commit — never silent auto-regeneration during an agent run.

### 3.6 `agentic-tui` Embedded Supervisor Parity Criteria (Expanded — Before Deprecation)
Deprecation of `src/supervisor/` is blocked until `NexumRuntimeAdapter` passes automated contract tests against a live `nexum/src/host/server.ts` instance for **all nine** criteria:
1. Session creation, listing, and restoration across TUI restarts.
2. Goal/task-chain submission, dependency status, and progress reporting.
3. Cooperative cancellation propagating through `AbortSignal` to in-flight tools/runs.
4. Approval request delivery, fail-closed 5-minute timeout, and `POST /runs/:id/interactions/:id/resolve` audit persistence.
5. Live SSE streaming with durable event IDs, gap-free replay from `GET /runs/:id/events`, and idempotent client processing (handling at-least-once delivery across reconnects without lost or double-applied state transitions).
6. Failure recovery and clear error surfacing (including `409 Conflict` concurrent-run rejection).
7. Deterministic verification-evidence propagation (no unverified success).
8. Budget/usage/cost telemetry surfacing (model calls, tool calls, steps, token/cost caps).
9. Permission-denial surfacing and audit consistency (denials never convert to silent success or fallback).

### 3.7 Local Evaluation-Pack Certification Limitations (Explicit)
- Verified from `ruby-agent-skills-local-pack/README.md` (`03cb0ee`):
  - **G1/G2:** Closed with owner-approved bounded corpus limits (47/47 IDs; historical Pass 7D8/7D9 CSV exports not recovered).
  - **G3:** Conditional (`CONDITIONALLY_CERTIFIED_WITH_EXPLICIT_RESTRICTIONS`, MRI Ruby `4.0.10`/`4.1.0`, 185 runs / 416 assertions / 0 failures / 1 `ri` skip per runtime; independent human/external review pending).
  - **G4:** **Open** (`244/244` rows `NOT_RUN`; official `skills-ref` and agent-harness runs incomplete).
  - **28 Pass 8B skills:** `DRAFT_NOT_TECHNICALLY_CERTIFIED` — **blocked from production routing** until G4 certification closes.

---

## Implementation Blockers Summary

1. Explicit **implementation authorization** (separate gate from recording Decisions 1–6 above).
2. Reconcile **10 unclassified `rfe_*` tools** in `agentic-rails-pack/mcp/permissions.yml` (classifying `rfe_rubycritic_report` as `test_execution` with enforced isolation) and update `ruby-rails-mcp-tools.md`.
3. Canonicalize duplicate `agentic-rails-pack` checkouts with provenance checks (resolve `8c65078c` vs `c033fc13` and nested `stack-pack/`).
4. Configure explicit fail-closed `McpTrustPolicy` (`defaultTrust: "ask"`) in Nexum Ruby/Rails profiles.
5. Keep **no DB MCP** and **no `coatepec`** enabled by default until source/security review and live `tools/list` classification complete.
6. Establish and test the **single authoritative quality baseline & identity ratchet** (`rfe_quality_gate` → `rubycritic-live` external-report mode parity test).
7. Add live contract test suite verifying all **9 parity criteria** between `NexumRuntimeAdapter` and `nexum/src/host/server.ts`.
8. Complete `FIX_PLAN_BACKEND=nexum` in `rubycritic-live` (confirming 0 direct `opencode` spawns under the Nexum backend) before deprecating the legacy standalone `local` subprocess path.

---

## 4. P0 Discovery-Only Scope & Authorization Boundary

P0 is a **discovery, provenance, and baseline preparation phase** — not an implementation phase. It requires its own explicit authorization separate from this ADR, and keeps P1–P8 behind subsequent approval gates.

### Authorized P0 Scope (Once P0 Is Explicitly Authorized)
1. Inspect all three `agentic-rails-pack` checkouts, including nested `stack-pack/`.
2. Record dirty/untracked files, branches, unique commits, and divergence across checkouts.
3. Verify canonical checkout provenance and pinned SHA (`c033fc13`).
4. Inspect existing Nexum trust defaults and identify exact Ruby/Rails policy configuration needed.
5. Compare all 23 live `rfe_*` tools against the existing `mcp/permissions.yml` inventory (without enabling new tools).
6. Identify live MCP tool-inventory and security-verification evidence requirements.
7. Inspect existing runtime contract-test infrastructure across `agentic-tui` and `nexum`.
8. Establish `rubycritic-live` external-report and Nexum remediation migration prerequisites.
9. Produce an evidence-backed P0 completion report with blockers and recommended P1 entry criteria.

### Explicit P0 Exclusions
- No application code or configuration modifications.
- No permission changes or enabling additional tools.
- No MCP installation or server activation.
- No repository archival, moving, symlinking, or restructuring.
- No Git mutations, commits, pushes, or releases.
- No implementation of P1–P8.

Read-only inspection and execution of existing non-mutating discovery/check commands are permitted during P0. If any command might mutate repository state, stop and report it instead.
