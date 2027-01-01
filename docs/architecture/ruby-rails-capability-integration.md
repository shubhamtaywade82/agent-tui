# Ruby/Rails Capability Integration Architecture

> **Status:** Architecture proposal (discovery & documentation only — no runtime code modified).
> **Inspected revisions (2027-01-01):**
> - `agentic-tui` (`agent-harnesses/agentic-tui`) — `HEAD` `30514f1`
> - `nexum` (`agent-harnesses/nexum`) — v3.0.1, `HEAD` `6ed511c`
> - `agentic-rails-pack` (`agentic-rails-pack`) — `HEAD` `c033fc13` *(newer checkout; older duplicate at `agent-skills/agentic-rails-pack` @ `8c65078c`)*
> - `rails-flow-explorer` (`developer-integrations/rails-flow-explorer`) — v0.12.1, `HEAD` `5c41942`
> - `rubycritic-live` (`ai-agents/rubycritic-live`) — `HEAD` `e189586`
> - `ruby-agent-skills-local-pack` (`ruby-agent-skills-local-pack`) — `HEAD` `03cb0ee`

---

## 1. Objective & Ownership Boundaries

Integrate the Ruby/Rails engineering repositories as a **layered capability ecosystem** around **Nexum** and **Agentic TUI**, without merging repositories or creating competing agent runtimes.

| Repository | Role | Authoritative Ownership | Must NOT Own |
|---|---|---|---|
| **agentic-tui** | Human-facing cockpit | Sessions UI, skill/graph/quality/MCP/worker views, approval UX, diff inspection | Direct MCP invocation, policy enforcement, model routing, duplicate quality baselines |
| **nexum** | Sole runtime authority | MCP client lifecycle, `ToolGateway`, `McpTrustPolicy`, `PolicyEngine`, model router, session/run state, SSE event stream, verification gate | Domain-specific Rails skill text, standalone visualization dashboards |
| **agentic-rails-pack** | Engineering intelligence | 100 Ruby/Rails skills, routing (`route_prompt`, `route_cross_pack`), companion contracts, `mcp/permissions.yml`, `bin/mcp-preflight` | Runtime tool execution, DB/shell access, target-repo graph caching |
| **rails-flow-explorer (`rfe-mcp`)** | Application intelligence | Evidence-backed `FeatureGraph`, 23 `rfe_*` MCP tools (symbol/source/path/impact/cycles/SOLID/patterns/test-quality/quality-gate/RubyCritic/external/Rails checks) | Skill routing, LLM orchestration, arbitrary shell/console execution |
| **rubycritic-live** | Quality workbench | Live Fastify UI + WebSocket stream, hotspot history, visual SARIF explorer | Direct `opencode` subprocess invocation, duplicate independent RubyCritic baseline |
| **ruby-agent-skills-local-pack** | Evaluation & certification | Pass 7E4 runtime bundle, Pass 9A–9D eval corpora, Pass 11 G1/G2 registers, `scripts/verify.sh` | Active production skill routing (28 Pass 8B skills remain `DRAFT_NOT_TECHNICALLY_CERTIFIED`) |

---

## 2. Current vs. Proposed Architecture

### Current State (Key Gaps Found in Source)

```mermaid
flowchart LR
    TUI["agentic-tui\n(Local agent.ts + 7 eager MCPs in 'all' mode)"]
    RCL["rubycritic-live\n(spawns rubycritic + opencode CLI directly)"]
    RFE["rails-flow-explorer\n(23 rfe_* tools)"]
    ARP["agentic-rails-pack\n(2 local checkouts! permissions.yml lists only 13 rfe_* tools)"]
    LP["ruby-agent-skills-local-pack\n(G3 conditional, G4 open)"]

    TUI -. "local MCP config" .-> ARP
    RCL -- "direct spawn opencode\n(bypasses Nexum)" --> OC["OpenCode Go"]
    RCL -- "duplicate rubycritic + baseline.json" --> RC["RubyCritic"]
    RFE -- "rfe_rubycritic_report + rfe_quality_gate" --> RC
```

### Proposed Target Architecture

```mermaid
flowchart TD
    Dev["Developer"] --> TUI["Agentic TUI (Cockpit)\nNexumRuntimeAdapter (HTTP+SSE v1.0.0)"]
    TUI <-->|"POST /sessions/:id/runs\nGET /runs/:id/events\nPOST /runs/:id/interactions/:id/resolve"| Host["Nexum Host\n(src/host/server.ts)"]

    subgraph Nexum["Nexum Runtime (Sole Execution Authority)"]
        Host --> GW["ToolGateway\n(schema → capability → policy → budget → idempotency)"]
        Host --> MG["ModelGateway + ScoredModelRouter"]
        Host --> Trust["McpTrustPolicy + resolveMcpEnv(credential:NAME)"]
        Trust --> MCP["MCP Client Factory\n(stdio / SSE / Streamable HTTP)"]
        Host --> QC["Quality Coordinator\n(canonical finding + single baseline)"]
    end

    MCP -->|"Default Profile"| ARP["agentic-rails-pack MCP\n(5 read-only skill/routing tools)"]
    MCP -->|"Default Profile"| RFE["rails-flow-explorer MCP\n(23 rfe_* tools)"]
    MCP -. "On-Demand Profiles" .-> Opt["coatepec · ask-rails-harness · debug-mcp\nruby-console-mcp · gems-mcp · context7 · DB · Playwright"]

    RFE -->|"Authoritative findings + SARIF"| QC
    QC -->|"External-report feed (future)"| RCL["rubycritic-live\n(UI/WS workbench only)"]
    RCL -. "Fix-plan request (no direct opencode)" .-> Host

    LP["ruby-agent-skills-local-pack\n(offline eval & regression gate)"] -. "Validates harness + routing" .-> Nexum
```

---

## 3. Core Integration Workflows

### A. Progressive Skill + Repository Intelligence Workflow
1. Nexum detects a Ruby/Rails repository (via `Gemfile` / `config/application.rb` or `rfe_get_repository`).
2. Nexum calls `agentic-rails-pack.route_prompt` (or `route_cross_pack` when companion packs exist) and loads **only** the selected `SKILL.md` files via `get_skill` — never all 100 skills.
3. Nexum calls `rfe_search_feature` → `rfe_get_symbol` / `rfe_get_source` → `rfe_get_feature_graph` / `rfe_impact_analysis` to build grounded repository context, preserving `explicit` vs `inferred` edge confidence and citations.
4. Implementation executes via Nexum's `ToolGateway` under the active permission profile.
5. Nexum runs `rfe_get_changed_impact`, `rfe_quality_gate` (`changedOnly: true`, `baselinePath`), and deterministic test/check commands (`rfe_rails_checks_report` or `coatepec`).
6. Completion requires objective check evidence, surfaced back to `agentic-tui` over SSE.

### B. Canonical Quality Remediation Workflow
- `rails-flow-explorer` produces normalized findings + SARIF.
- `rubycritic-live` displays live reports, hotspots, and history without spawning its own `opencode` subprocess.
- When a developer asks for a fix plan from `rubycritic-live`, it submits a structured request to Nexum, which applies `agentic-rails-pack` skill routing, Nexum model routing, approval gates, and verification.

---

## 4. Key Discovery Findings (Evidence-Backed)

1. **Stale `rfe_*` inventory in `agentic-rails-pack/mcp/permissions.yml`:** Lists **13** `rfe_*` tools, whereas `rails-flow-explorer` v0.12.1 (`packages/mcp-server/src/tools.ts`) registers **23** `rfe_*` tools. Under `defaults.unknown_tool: deny`, **10** newer quality/analysis tools are silently blocked. `ruby-rails-mcp-tools.md` also still says "Thirteen `rfe_*` tools".
2. **Duplicate local `agentic-rails-pack` checkouts:** `agentic-rails-pack` (`c033fc13`, 2027-01-01) is newer than `agent-skills/agentic-rails-pack` (`8c65078c`, 2026-12-28, which removed a `PreToolUse` hook). Deployments must pin a single canonical root.
3. **Model-routing bypass in `rubycritic-live`:** `server/ai-review.js:120` spawns `opencode` directly (defaulting to `opencode-go/glm-5.3-flash`), bypassing Nexum's `ModelGateway`, failover, key pool, and audit trail.
4. **Quality execution & baseline duplication:** `rubycritic-live/server/index.js:295` runs `rubycritic` directly against its own `baseline.json` (`server/baseline.js`), duplicating `rfe_rubycritic_report` and `rfe_quality_gate`.
5. **Backward-compatible trust default in Nexum:** `nexum/src/mcp/trust.ts` defaults `defaultTrust` to `"trusted"`. Ruby/Rails profiles must explicitly opt into fail-closed rules (`unknown_tool: deny`) and `credential:NAME` indirection (`src/mcp/env.ts`).
6. **Local pack certification boundary:** `ruby-agent-skills-local-pack` reports G3 conditional (`CONDITIONALLY_CERTIFIED_WITH_EXPLICIT_RESTRICTIONS`) and G4 **Open** (`244/244` rows `NOT_RUN`); its 28 Pass 8B skills are marked `DRAFT_NOT_TECHNICALLY_CERTIFIED`.
7. **Existing reusable pieces already built:**
   - `agentic-tui` now has `NexumRuntimeAdapter` (`src/runtime/nexum-adapter.ts`), `LocalRuntimeAdapter` (`src/runtime/local-adapter.ts`), `AGENT_TOOLS=core` (14 tools, zero eager MCP spawns), `edit_file`/`grep`/`glob`, `run_verification`, approval audit JSONL, and `doctor --json`.
   - `nexum` already has stdio/SSE/Streamable HTTP MCP client transports (`src/mcp/adapter/mcp-client-factory.ts`), `McpTrustPolicy`, `resolveMcpEnv`, and `ToolGateway` v2 (`src/tools/gateway/tool-gateway.ts`).
   - `agentic-rails-pack` already has `bin/mcp-preflight` and `lib/ruby_agent_skills/rfe_discovery_adapter.rb`.

---

## 5. Failure & Cancellation Behavior

- **MCP server crash / unavailable:** Nexum marks the server unhealthy, emits an observable event to `agentic-tui`, degrades gracefully (never fakes success), and allows explicit retry/reconnect.
- **Long-running MCP calls:** `AbortSignal` flows from Nexum's `CancellationScope` → `ToolGateway` → MCP transport so cancelling a run aborts in-flight analysis/test calls cleanly.
- **TUI disconnect:** Nexum keeps authorized runs executing; reattaching `agentic-tui` replays missed events from `GET /runs/:id/events`.
- **Stale/dirty repository state:** `rfe_get_repository` / `rfe_health` expose freshness and dirty-tree provenance; TUI must never display stale graph edges as current runtime traces.

---

## 6. Acceptance Criteria

- [ ] Nexum is the sole runtime authority; `agentic-tui` issues zero raw MCP calls in `nexum` mode.
- [ ] Only one canonical `agentic-rails-pack` root is configured.
- [ ] `agentic-rails-pack` and `rails-flow-explorer` work together without loading all 100 skills.
- [ ] All 23 live `rfe_*` tools are explicitly classified and dynamically discovered from `tools/list`.
- [ ] Unknown MCP tools remain denied until reviewed.
- [ ] Graph edges retain `explicit` / `inferred` confidence and evidence citations in TUI.
- [ ] One canonical quality finding schema & baseline governs both RFE and `rubycritic-live`.
- [ ] Draft skills from `ruby-agent-skills-local-pack` cannot enter production routing.
- [ ] Same Nexum runtime serves both `agentic-tui` and headless CLI/CI callers.
