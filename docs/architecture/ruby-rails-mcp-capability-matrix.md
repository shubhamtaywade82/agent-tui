# Ruby/Rails MCP Capability Matrix

> **Purpose:** Authoritative inventory comparing documented vs. live-inspected MCP servers, tools, transports, overlaps, and default/optional/prohibited classification.

---

## 1. Default Core Profile (Enabled by Default for Rails Workspaces)

### A. `agentic-rails-pack` MCP (`ruby bin/mcp-server`)
- **Transport:** STDIO (JSON-RPC 2.0)
- **Source verified:** `agentic-rails-pack/lib/ruby_agent_skills/mcp_server/{server,tools}.rb`
- **Trust:** `trusted` (local pack pinned to canonical checkout; never dual-mount older `agent-skills/agentic-rails-pack`)

| Exact Tool | Capability | Mutates? | Purpose |
|---|---|---|---|
| `list_skills` | `metadata_read` | No | List all 100 skills with family, path, language, version |
| `get_skill` | `source_read` | No | Load one `SKILL.md` by name (progressive disclosure) |
| `route_prompt` | `metadata_read` | No | Route task prompt to primary + secondary Ruby/Rails skills |
| `list_companions` | `metadata_read` | No | List declared companion packs, collisions, seam contracts |
| `route_cross_pack` | `metadata_read` | No | Route prompt across this pack and installed companion packs |

### B. `rails-flow-explorer` MCP (`rfe-mcp`, v0.12.1)
- **Transport:** STDIO (Node.js 24+)
- **Source verified:** `rails-flow-explorer/packages/mcp-server/src/tools.ts` (**23 registered tools** — README matches; **`agentic-rails-pack/mcp/permissions.yml` is missing the 10 marked ⚠️**)

| Exact Tool | Current `permissions.yml` | Proposed Capability | Mutates? | Notes |
|---|---|---|---|---|
| `rfe_health` | `metadata_read` | `metadata_read` | No | Probes `rails-ai-context`, cache, repo count, `ruby -rprism` |
| `rfe_get_capabilities` | `metadata_read` | `metadata_read` | No | Provider version, tools, graph kinds, limits |
| `rfe_list_repositories` | `metadata_read` | `metadata_read` | No | Registered repos with branch/revision |
| `rfe_get_repository` | `metadata_read` | `metadata_read` | No | Single-repo path, branch, revision, freshness |
| `rfe_search_feature` | `metadata_read` | `metadata_read` | No | Feature/route/class symbol search |
| `rfe_get_feature_graph` | `metadata_read` | `metadata_read` | No | Bounded evidence-annotated graph slice |
| `rfe_get_symbol` | `metadata_read` | `metadata_read` | No | One symbol + incoming/outgoing edges |
| `rfe_get_source` | `source_read` | `source_read` | No | Bounded, secret-checked, `realpath`-contained source range |
| `rfe_find_path` | `metadata_read` | `metadata_read` | No | Shortest static directed path (`[]` = disconnected) |
| `rfe_impact_analysis` | `metadata_read` | `metadata_read` | No | Direct/transitive callers, dependents, related tests |
| `rfe_explain_edge` | `metadata_read` | `metadata_read` | No | Edge confidence (`explicit`/`inferred`) & evidence |
| `rfe_get_changed_impact` | `metadata_read` | `metadata_read` | No | Blast radius for changed files / `git diff` |
| `rfe_dependency_cycles` | ⚠️ **MISSING (denied)** | `metadata_read` | No | Strongly-connected circular dependency report |
| `rfe_solid_audit` | ⚠️ **MISSING (denied)** | `metadata_read` | No | Graph-based SRP + DIP heuristic (not OCP/LSP/ISP) |
| `rfe_design_patterns` | ⚠️ **MISSING (denied)** | `metadata_read` | No | Recognized Ruby/Rails patterns + confidence |
| `rfe_dead_code` | ⚠️ **MISSING (denied)** | `metadata_read` | No | Potentially unused methods/classes/tests/routes |
| `rfe_complexity_report` | ⚠️ **MISSING (denied)** | `metadata_read` | No | Method/class complexity hotspots |
| `rfe_quality_gate` | ⚠️ **MISSING (denied)** | `metadata_read` | No | Aggregated gate; supports `changedOnly` + `baselinePath` |
| `rfe_test_quality` | ⚠️ **MISSING (denied)** | `metadata_read` | No | Test-to-code coverage, assertion density, test smells |
| `rfe_rubycritic_report` | ⚠️ **MISSING (denied)** | `test_execution` or `metadata_read`* | Runs RubyCritic | Invokes RubyCritic (Reek/Flay/Flog) locally; classify carefully before auto-allowing |
| `rfe_external_quality_report` | ⚠️ **MISSING (denied)** | `test_execution` | Runs opt-in tools | RuboCop, Brakeman, bundler-audit (disabled by default) |
| `rfe_rails_checks_report` | ⚠️ **MISSING (denied)** | `test_execution` | Runs checks | RSpec/Minitest, SimpleCov, Zeitwerk, migrations |
| `rfe_refresh_graph` | `filesystem_write` | `filesystem_write` | Cache only | Writes RFE SQLite cache, never repo files; approval-gated under `test`/`maintenance` |

\* `rfe_rubycritic_report` executes the local `rubycritic` binary; classify as `test_execution` (isolated profile) if untrusted repos are analyzed, or `metadata_read` only in trusted dev workspaces.

---

## 2. Optional Task-Scoped MCP Profiles

Source: `agentic-rails-pack/skills/agent-workflow/references/ruby-rails-mcp-tools.md` (checked against upstream docs as of 2026-11-10; live `tools/list` must be reviewed before enabling any server).

| Server | Transport | Scope / Install | Profile | Recommendation | Overlap / Notes |
|---|---|---|---|---|---|
| `coatepec` | STDIO | Local sidecar | `test` | **Preferred** for focused RSpec | Isolated warm test worker; no shell or DB write tools |
| `ask-rails-harness-mcp` | STDIO | Project Gemfile (`bundle exec`) | `test` / `maintenance` | Optional broader Rails loop | Includes `run_command` (shell) & `run_tests`; NOT wholly read-only |
| `ask-ruby-harness-mcp` | STDIO | Global or Gemfile | `test` / `maintenance` | Non-Rails Ruby gems only | Do not enable alongside `ask-rails-harness-mcp` |
| `rails-mcp-server` | STDIO (opt HTTP) | Global gem | `inspect` | Fallback if RFE unavailable | Overlaps RFE; lacks evidence-backed graph & impact analysis |
| `rails-ai-context` | STDIO | Upstream dep of RFE | Internal to RFE | Do not mount separately | Already executed by RFE; mounting twice wastes context |
| `rails-ai-bridge` | STDIO | Global tool | `inspect` | Alternative only | Overlaps RFE |
| `ruby-console-mcp` | STDIO | Global npm / `npx` | `console` | **Temporary only** | Persistent arbitrary Ruby execution; explicit approval required |
| `debug-mcp` | STDIO | Global or Gemfile | `debug` | **Temporary only** | Paused-process inspection/stepping; loopback only, stop after use |
| `@ruby-mcp/gems-mcp` | STDIO | Standalone Node | `maintenance` | Approved dep maintenance | Gemfile/gemspec writes require human diff review |
| `Context7` | STDIO / HTTP | External service | `external_context` | On-demand docs lookup | External network fetch (`external_context_fetch`) |
| `postgres-mcp-pro` / `devdb` / `ruby-postgres-mcp-server` | STDIO | Pick **one** per project | `database_admin` | Disposable dev/test DB only | Never connect to production; `execute_sql` = approval required |
| `playwright` / `web-dev-mcp-gateway` | STDIO | Browser testing | `browser_automation` | E2E tasks only | Separate browser process from sensitive host services |
| `sentry` | STDIO / HTTP | Incident triage | Explicitly enabled | Incident profile only | Event payloads may contain PII/request bodies |
| Task Completion Verifier MCP | STDIO | Verification | Final gate | Optional self-check | Never replaces deterministic project test suite |

---

## 3. Prohibited / Out-of-Scope for Default Developer Cockpit

| Component | Category | Reason |
|---|---|---|
| `ActionMCP`, `active_mcp`, `mcp_on_ruby`, `hitch-rails` | Application-side MCP frameworks | Expose app business logic over HTTP; require app-side auth, authz, consent, and audit. Do **not** install merely to inspect a Rails app. |
| Production DB / console / SSH targets | Privileged targets | Denied by default (`defaults.production: deny`). |
| `ruby-agent-skills-local-pack` (`skills/ruby-agent-skills-pass8b/`) | Draft evaluation skills (28 skills) | Marked `DRAFT_NOT_TECHNICALLY_CERTIFIED`; G4 open (`244/244` `NOT_RUN`). Evaluation corpus only. |
| `rubycritic-live` direct `opencode` subprocess | Model-routing bypass | Must route fix-plan generation through Nexum's `ModelGateway`. |
| Unclassified / unknown MCP tools | Untrusted surface | Fail-closed deny until reviewed against live `tools/list`. |

---

## 4. Stale / Inconsistent Inventories Found

1. `agentic-rails-pack/mcp/permissions.yml`: missing 10 of 23 live `rfe_*` tools.
2. `agentic-rails-pack/skills/agent-workflow/references/ruby-rails-mcp-tools.md`: states "Thirteen `rfe_*` tools" instead of 23.
3. Duplicate `agentic-rails-pack` checkouts locally (`c033fc13` vs `8c65078c`), with different hook states (`PreToolUse` removed in the older checkout).
4. `agentic-rails-pack/mcp/permissions.yml` companion starter mappings (`postgres-mcp-pro`, `devdb`, `playwright`, `github`, `sentry`, `context7`) are explicitly documented as **illustrative** and must be verified against each server's live `tools/list`.
