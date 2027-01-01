# Ruby/Rails Integration Roadmap & Verification Plan

> **Guiding principle:** Ship **P0–P4** first as a cohesive, verifiable Rails engineering cockpit (skills + graph + unified quality + security). Keep optional debugging/DB/browser MCPs task-scoped, and keep `ruby-agent-skills-local-pack` strictly in the offline evaluation loop.

---

## 1. Ordered Implementation Phases

| Phase | Scope | Primary Repos | Key Deliverables | Priority |
|---|---|---|---|---|
| **P0** | Contracts & inventory reconciliation | `agentic-rails-pack`, `rails-flow-explorer`, `agentic-tui` | Pin single canonical `agentic-rails-pack` root; add 10 missing `rfe_*` tools to `mcp/permissions.yml`; update `ruby-rails-mcp-tools.md` (13 → 23 tools); finalize `CanonicalQualityReport` JSON schema | **Critical** |
| **P1** | Nexum MCP runtime & trust hardening | `nexum` | Explicit fail-closed Ruby/Rails profile (`defaultTrust: "ask"`, `unknown_tool: deny`, `credential:NAME`); dynamic `tools/list` classification; health/preflight events; `AbortSignal` cancellation propagation | **Critical** |
| **P2** | `agentic-rails-pack` skill routing | `nexum`, `agentic-rails-pack` | Connect `bin/mcp-server` via Nexum STDIO transport; progressive loading (`route_prompt` / `route_cross_pack` → `get_skill` only for selected skills); emit `skills.routed` event | **Critical** |
| **P3** | `rails-flow-explorer` intelligence | `nexum`, `rails-flow-explorer` | Connect `rfe-mcp` (23 tools); preserve `explicit`/`inferred` edge confidence & citations; wire `rfe_get_changed_impact` + `rfe_quality_gate` into verification loop | **Critical** |
| **P4** | Unified quality & `rubycritic-live` | `rubycritic-live`, `nexum`, `rails-flow-explorer` | Add `QUALITY_REPORT_SOURCE=external` (consume RFE report/SARIF) and `FIX_PLAN_BACKEND=nexum` (deprecate direct `spawn('opencode')`); single baseline identity ratchet | **High** |
| **P5** | Testing & temporary debugging profiles | `nexum` | Add `coatepec` (preferred RSpec worker) and optional `ask-rails-harness-mcp`; temporary gated `debug-mcp` / `ruby-console-mcp` profiles with auto-detach banner | **High** |
| **P6** | Optional developer tooling profiles | `nexum` | One DB MCP provider per project (disposable dev/test only), `@ruby-mcp/gems-mcp` (diff-reviewed dep writes), `Context7`, `Playwright`, `Sentry` | Medium |
| **P7** | Cockpit TUI panels | `agentic-tui` | Wire `Chat.tsx` to `NexumRuntimeAdapter` when `AGENT_RUNTIME=nexum`; add `[Rails]` and `[Quality]` tabs, 6-state MCP health matrix, and approval countdown/risk badge | **High** |
| **P8** | Local-pack evaluation & certification | `ruby-agent-skills-local-pack`, `nexum` | Run comparative Pass 9A–9D evaluation matrix across 4 capability stacks without promoting draft Pass 8B skills into production routing | **High** |

*Recommended first usable release:* **P0–P4** (plus minimal P7 readout).

---

## 2. Unresolved Decisions (Require Owner Sign-Off Before Implementation)

1. **Canonical `agentic-rails-pack` checkout:** Confirm `agentic-rails-pack` (`c033fc13`) is canonical and archive/remove the older `agent-skills/agentic-rails-pack` (`8c65078c`, which removed `PreToolUse`).
2. **Classification of `rfe_rubycritic_report`:** Should it be `test_execution` (isolated profile required, strictest) or `metadata_read` (allowed in trusted dev `inspect` profile)?
3. **Database MCP standard:** Pick one default among `postgres-mcp-pro`, `devdb`, and `ruby-postgres-mcp-server`.
4. **RSpec runner default:** Prefer `coatepec` (isolated warm worker, narrower surface) vs `ask-rails-harness-mcp` (broader Rails shell/DB/log access)?
5. **`rubycritic-live` deprecation timeline:** Keep `LOCAL` mode as fallback indefinitely or remove direct `spawn('opencode')` immediately once `FIX_PLAN_BACKEND=nexum` passes integration tests?
6. **Embedded `src/supervisor/` in `agentic-tui`:** Confirm deprecation timeline once `NexumRuntimeAdapter` replaces read-only polling on `:7480`.

---

## 3. Version Compatibility Risks

| Component | Risk / Floor | Mitigation |
|---|---|---|
| `rails-flow-explorer` (`rfe-mcp`) | Requires Node.js 24+; wraps `rails-ai-context` | Run `rfe-mcp --check` during P1 preflight |
| `rails-mcp-server` | Upstream Ruby >= 3.3 | Check installed gemspec before enabling fallback |
| `ask-ruby-harness-mcp` / `debug-mcp` | Upstream Ruby >= 3.2 | Pin in project Gemfile when reproducibility matters |
| `@ruby-mcp/gems-mcp` | npm v0.3.0 (~1 yr stale cadence) | Review maintenance & lock version before team rollout |
| `ActionMCP` | Ruby >= 3.4.8 / 4.0, Rails >= 8.1.1, HTTP only | Out of scope for default dev cockpit |
| `agentic-rails-pack` | Dual local checkouts with hook drift | Enforce single canonical path + checksum verification |

---

## 4. Deterministic Verification Plan

### A. Static & Policy Verification (Per Phase)
- `agentic-rails-pack`: run `bin/skill-pack-verify`, `bin/skill-pack-doctor`, and `bin/mcp-preflight` against live `rfe-mcp` confirming all **23/23** `rfe_*` tools are classified (0 unknown denied unexpectedly).
- `rails-flow-explorer`: run `rfe-mcp --check` and existing MCP smoke/schema tests.
- `agentic-tui`: `npm run typecheck && npm test` (340+ tests including `runtime-adapter`, `opencode-provider`, `coding-tools`, `verify`).
- `nexum`: MCP trust policy unit tests (verify `defaultTrust: "ask"`, unknown tool deny, `credential:NAME` resolution, `allow_session` downgrade).
- `ruby-agent-skills-local-pack`: `bash scripts/verify.sh` (verifies SHA-256 manifests, Pass 7E4/Pass 9/Pass 11 invariants, draft status preserved).

### B. Contract & Integration Tests
1. **Skill routing:** prompt mentioning Active Record N+1 invokes `route_prompt` + `get_skill` for selected skills only (context size bounded, never all 100 skills).
2. **Graph provenance:** `rfe_get_feature_graph` output preserves `explicit` vs `inferred` flags and file/line citations into `agentic-tui` events.
3. **Quality parity:** `CanonicalQualityReport` produced by RFE ingests into `rubycritic-live` external mode with matching finding counts, baseline suppressions, and gate verdict.
4. **No model-routing bypass:** `rubycritic-live` fix-plan action emits a request to Nexum Host and spawns **0** `opencode` child processes.
5. **Cancellation & reconnect:** aborting a long-running `rfe_rails_checks_report` or `coatepec` test run cancels via `AbortSignal`; killing `agentic-tui` mid-run leaves Nexum running and replays missed SSE events on restart.

### C. Comparative Evaluation Matrix (P8)
Using `ruby-agent-skills-local-pack` corpora + `agentic-tui/scripts/bench-harness.ts` (3 runs per task, clean isolated worktrees):
1. `Model + Nexum + agentic-rails-pack`
2. `Model + Nexum + agentic-rails-pack + rails-flow-explorer`
3. `Model + Nexum + agentic-rails-pack + rails-flow-explorer + Quality`
4. `Model + Nexum + Full Rails MCP Profile`

Record: skill-routing accuracy, RFE component recall, impact-analysis accuracy, RubyCritic/RuboCop delta, RSpec/Minitest pass rate, steps/success, tokens/cost per verified task, and false-success rate (**target: 0**).

---

## 5. Missing Tests & Contract Gaps Identified

- No live contract test verifying `agentic-rails-pack/mcp/permissions.yml` stays in sync with `rails-flow-explorer`'s registered `server.registerTool(...)` list (this is why 10 tools drifted silently).
- No integration test between `agentic-tui`'s `NexumRuntimeAdapter` and a live `nexum/src/host/server.ts` instance (current test uses a local stub HTTP+SSE server).
- No external-report ingestion mode or contract test in `rubycritic-live` yet.
- `ruby-agent-skills-local-pack` Pass 9A–9D agent-harness runs are `0/244` executed (`NOT_RUN`).
