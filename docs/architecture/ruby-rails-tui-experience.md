# Ruby/Rails TUI Experience Blueprint

> **Design rule:** `agentic-tui` is the **operational cockpit** for Ruby/Rails engineering over Nexum (and standalone local mode). Every badge, edge, finding, and status indicator originates from runtime events or tool responses — never invented client-side.

---

## 1. Existing TUI Surfaces to Build Upon

Already present in `agentic-tui` (`30514f1`):
- Top header (`src/App.tsx`): tabs (`Chat`, `System`, `GenUI`, `Supervisor`), provider/model badge, git branch badge, skills modal (`570` skills), model selector modal (`Ctrl+O`).
- `MissionBar` (`src/components/MissionBar.tsx`): collapsible task-progress strip.
- `Chat` (`src/components/Chat.tsx`, `ChatAccordion.tsx`): unified `runAgent` loop, compact assistant headers (`✦ <model> · <duration>s · <tokens>t`), inline approval banner (`Allow once [Y]` / `Deny [N]`) with diff preview, `/sessions`, `/resume`, `/diff`, `/verify`.
- `StatusBar` (`src/components/StatusBar.tsx`): OpenCode key pool (`key1`/`key2`), live usage windows (`5h / wk / mo`), `WorkersPanel` (`src/components/WorkersPanel.tsx`) with click-to-cancel.
- `SupervisorPanel` (`src/components/SupervisorPanel.tsx`): read-only HTTP polling of `:7480`.

---

## 2. Target Rails Workspace Layout

```text
┌─ ⚡ Agentic TUI  [Chat]  [Rails]  [Quality]  [System]  [Supervisor]   ● nexum  main  core(14) ─┐
│ Mission: 3/5 (60%) • ▸ add-refund-service (RSpec running)                          [ACTIVE]    │
├────────────────────────────────────────────────────────────────────────────────────────────────┤
│  Main View (depends on active tab)                                                             │
│                                                                                                │
│  [Chat]       Single event-driven transcript, compact thinking, inline diff approvals          │
│  [Rails]      Activated skills + FeatureGraph slice + impact/blast-radius + source preview     │
│  [Quality]    Unified findings (RubyCritic/RuboCop/Brakeman/RSpec), baseline delta, SARIF      │
│  [System]     MCP registry (6 trust states), model pool & quotas, context/compaction, workers  │
│  [Supervisor] Nexum mission runs / goal chains / event replay / cancel & resume                │
├────────────────────────────────────────────────────────────────────────────────────────────────┤
│ ❯ Type prompt or /command...                                                       0c · ~0t   │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
 PgUp/PgDn Scroll • Ctrl+O Model • Ctrl+T View • Ctrl+S Sessions • Ctrl+F Find
```

---

## 3. Specific Panel Contracts

### A. Skills Routing & Loaded Context (inside `Rails` tab & inline turn chip)
- Shows exact skills returned by `agentic-rails-pack.route_prompt` / `route_cross_pack` (never hardcoded).
- Displays: skill ID, pack/version, routing rationale, loaded references, and companion-pack recommendations.
- Clearly marks **progressive disclosure**: e.g., `5 of 100 skills loaded (~1.8k tokens)`.

### B. Rails Feature Graph & Impact View (inside `Rails` tab)
- Driven by `rfe_get_feature_graph`, `rfe_impact_analysis`, `rfe_find_path`, `rfe_get_changed_impact`.
- **Mandatory confidence visual separation:**
  - `explicit` edges: solid glyph (`───▶`) + citation (`file:line`).
  - `inferred` edges: dashed glyph (`- - ▶`) + `[inferred]` tag.
- Never labels static call paths as runtime execution traces.
- Includes freshness badge from `rfe_get_repository` (`clean` / `dirty` / `stale cache — run rfe_refresh_graph`).

### C. Code Quality & RubyCritic Findings View (inside `Quality` tab)
- Consumes `CanonicalQualityReport` (from RFE / Nexum Quality Coordinator).
- Shows per-provider status chips (`ok`, `disabled`, `unavailable`, `failed`) — never hides `unavailable` behind `PASS`.
- Filters: `new only` (non-baselined), `changed files`, severity (`error`/`warning`/`info`), tool (`rubycritic`/`rubocop`/`brakeman`/`bundler-audit`).
- Shows baseline summary (`suppressed: N`, mode: `identity` | `fingerprint`) and links to open `rubycritic-live` for rich visual hotspot history or request a fix plan via Nexum.

### D. MCP Registry & Health View (inside `System` tab)
Displays all **6 distinct trust states** per server (never collapsing them to a single green dot):

```text
agentic-rails-pack   [STDIO]  cfg ✓  healthy ✓  tools: 5    policy: inspect        approval: none
rails-flow-explorer  [STDIO]  cfg ✓  healthy ✓  tools: 23*  policy: inspect (10!)  approval: refresh_graph
ask-rails-harness    [STDIO]  cfg ✓  healthy —  tools: —    policy: disabled       approval: shell/db
ruby-console-mcp     [STDIO]  cfg —  healthy —  tools: —    policy: temporary      approval: explicit
```
*(\*highlights any live `tools/list` entry unclassified in `permissions.yml` as denied!)*

### E. RSpec / Minitest Execution & Verification Evidence
- Inline summary row after test runs: command, exit code, duration, example/assertion counts, failure list, artifact path for full output.
- Task completion badge reflects **actual deterministic check status** (`PASS` / `FAIL` / `UNVERIFIED`).

### F. Debugging Sessions (temporary `debug` / `console` profiles)
- Persistent amber banner whenever `debug-mcp` or `ruby-console-mcp` is active:
  `⚠ Active debug/console session — arbitrary code execution enabled · [Stop & detach]`
- Shows loopback endpoint, active timeout, and session expiry.

### G. Approval Requests
- Unified inline card for both `LocalRuntimeAdapter` and `NexumRuntimeAdapter`:
  - Tool name, server name, capability class, risk badge (`low`/`medium`/`high`/`critical`).
  - Targeted preview: unified diff (`edit_file`), command (`run_shell`), SQL (`execute_sql`), or path (`write_file`/`delete_path`).
  - Actions: `Allow once [Y]` / `Allow session [S]` *(hidden for `always_confirm` tools)* / `Deny [N]`.
  - Countdown timer matching the 5-minute fail-closed timeout.

---

## 4. Accessibility & Fallback Rules

- Never rely on color alone — pair every status color with a glyph (`●`, `✓`, `✗`, `⚠`, `▸`, `───▶`, `- - ▶`).
- Keep fullscreen alternate screen free of raw stdout/stderr logs (`setConsoleLogging(false)` already implemented in `src/index.tsx`).
- Support non-interactive / `--plain` / `--json` paths (`src/cli.ts`) for headless CI and screen readers.
- Cap header metadata rows cleanly (already capped at 110 cols in `ChatAccordion.tsx`) so timestamps remain legible on ultra-wide terminals.

---

## 5. UX Evaluation Metrics

Measure alongside agent task benchmarks:
- Time to interactive (target: < 500 ms with `AGENT_TOOLS=core` & lazy MCP)
- First-token display latency
- Event drop / duplicate rate during SSE replay after reconnect
- Approval card correctness (`always_confirm` never offers `allow_session`)
- CPU / memory overhead while streaming and polling
