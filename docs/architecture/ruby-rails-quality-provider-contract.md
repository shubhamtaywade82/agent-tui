# Ruby/Rails Quality Provider Contract

> **Core rule:** **One canonical finding schema, one authoritative baseline, and one verification gate.** Do not maintain two independent RubyCritic baselines that can disagree about whether a change regresses quality.

---

## 1. Current Overlap & Duplication Found

| Area | `rails-flow-explorer` (`5c41942`) | `rubycritic-live` (`e189586`) | Conflict |
|---|---|---|---|
| RubyCritic execution | `rfe_rubycritic_report` (normalized ratings, smells, duplication, complexity, churn, fingerprints) | `server/index.js:295` spawns `rubycritic` directly with `-f json` | Duplicate runs & divergent target dirs |
| Baseline & ratchet | `rfe_quality_gate` accepts `changedOnly`, `base`, `changedFiles`, `baselinePath` | `server/baseline.js` writes `baseline.json`; `server/quality.js` runs `ratchetByIdentity` / `ratchetByFingerprint` | Two baselines can disagree |
| SARIF export | Normalized findings & diagnostics | `GET /api/sarif` (`server/quality.js`) | Duplicate SARIF generators |
| AI fix-plan generation | None (pure analysis/evidence server) | `POST /api/ai-review` & `/api/ai-review/file` (`server/ai-review.js:120`) spawn `opencode` directly (`opencode-go/glm-5.3-flash`) | Bypasses Nexum `ModelGateway`, failover, key pool, and policy |

### Existing `rubycritic-live` HTTP & WebSocket Surface (Inspected)
- `GET /healthz`, `GET /api/status`, `GET /api/report`, `POST /api/run`
- `GET /api/baseline`, `POST /api/baseline`, `DELETE /api/baseline`
- `GET /api/gate`, `GET /api/sarif`
- `POST /api/ai-review`, `POST /api/ai-review/cancel`, `POST /api/ai-review/file`
- `GET /ws` (events: `status`, `report`, `ai-progress`, `error`)

---

## 2. Canonical Ownership Split

```yaml
quality:
  rubycritic:
    provider: rails_flow_explorer   # Authoritative runner + baseline + gate
    live_workbench: true            # rubycritic-live consumes external report
    shared_findings: true
  external:
    rubocop: opt_in
    brakeman: opt_in
    bundler_audit: opt_in
  rails_checks:
    tests: rspec_or_minitest        # Coatepec or deterministic runner
    simplecov: opt_in
    zeitwerk: opt_in
    migrations: opt_in
```

- **Authoritative provider:** `rails-flow-explorer` (`rfe_rubycritic_report`, `rfe_external_quality_report`, `rfe_rails_checks_report`, `rfe_quality_gate`).
- **Visualization workbench:** `rubycritic-live` consumes RFE's canonical report JSON/SARIF via a new opt-in external-report mode instead of spawning `rubycritic` independently.
- **Remediation routing:** `rubycritic-live` posts structured smell/hotspot context to Nexum (`POST /sessions/:id/runs`), which routes through `agentic-rails-pack` → Nexum `ModelGateway` → approval gate → implementation → verification. Direct `spawn('opencode', ...)` in `server/ai-review.js` is deprecated once Nexum wiring lands.

---

## 3. Canonical Quality Finding Schema

Every provider (`rubycritic`, `rubocop`, `brakeman`, `bundler-audit`, `rspec`, `minitest`, `simplecov`, `zeitwerk`, `migrations`, `rfe_solid_audit`, `rfe_complexity_report`) normalizes into one contract:

```typescript
export type QualityTool =
  | 'rubycritic'
  | 'rubocop'
  | 'brakeman'
  | 'bundler-audit'
  | 'rspec'
  | 'minitest'
  | 'simplecov'
  | 'zeitwerk'
  | 'migrations'
  | 'rfe_complexity'
  | 'rfe_solid'
  | 'rfe_cycles'
  | 'rfe_dead_code';

export type ProviderStatus = 'ok' | 'disabled' | 'unavailable' | 'failed';
export type FindingSeverity = 'error' | 'warning' | 'info';

export interface CanonicalQualityFinding {
  id: string;                 // Deterministic line-independent identity
  fingerprint: string;        // Fallback hash (matches RCL & RFE semantics)
  tool: QualityTool;
  rule: string;               // e.g. 'LongParameterList', 'Rails/OutputSafety'
  severity: FindingSeverity;
  message: string;
  file?: string;              // Repo-relative POSIX path
  line?: number;
  endLine?: number;
  baselined: boolean;
  confidence?: 'explicit' | 'inferred';
  evidence?: string;
}

export interface CanonicalQualityReport {
  schemaVersion: '1.0.0';
  repository: string;
  revision: string;
  dirty: boolean;
  generatedAt: string;        // ISO 8601 UTC
  scope: 'full' | 'changed_only';
  providers: Record<QualityTool, { status: ProviderStatus; version?: string; durationMs?: number; diagnostic?: string }>;
  findings: CanonicalQualityFinding[];
  baseline?: { active: boolean; path?: string; mode?: 'identity' | 'fingerprint'; suppressed: number };
  passed: boolean;
}
```

### Mandatory Honesty Rules
- A provider with status `disabled`, `unavailable`, or `failed` **never** renders as `PASS`.
- `rfe_solid_audit` reports **SRP and graph-based DIP heuristics only** — never claim OCP, LSP, or ISP coverage.
- Dirty working-tree runs record `dirty: true` so evidence is traceable.
- `changedOnly: true` scopes findings to changed files while preserving baseline suppression counts.

---

## 4. Baseline & Gate Precedence

1. **Single baseline identity:** Line-independent identity counts (reusing `rubycritic-live`'s `ratchetByIdentity` semantics so moving code down 5 lines does not create a fake regression) take precedence over legacy fingerprint sets.
2. **Pre-existing debt vs. regression:**
   - Baselined findings are reported (`baselined: true`, counted in `baseline.suppressed`) without failing the gate.
   - New findings introduced outside the baseline fail the gate (`passed: false`).
3. **Completion gate:** Nexum's verifier rejects marking a task complete if any required check fails or reports `unavailable` when declared mandatory.

---

## 5. Remediation Flow (No Bypass)

```mermaid
flowchart LR
    RFE["rails-flow-explorer\n(Canonical report + SARIF)"] --> QC["Nexum Quality Coordinator"]
    QC --> RCL["rubycritic-live\n(Hotspots / History UI)"]
    RCL -- "Fix-plan request" --> Nexum["Nexum Host\n(POST /sessions/:id/runs)"]
    Nexum --> ARP["agentic-rails-pack\n(route_prompt)"]
    ARP --> MG["Nexum ModelGateway\n(selected model)"]
    MG --> Gate["Approval Gate\n(edit_file diff preview)"]
    Gate --> Ver["Verification\n(rfe_quality_gate + tests)"]
```

---

## 6. Migration Steps (Without Breaking Existing Repos)

1. Keep `rubycritic-live` standalone mode working via `QUALITY_REPORT_SOURCE=local` (current behavior).
2. Add `QUALITY_REPORT_SOURCE=external` (ingesting RFE `CanonicalQualityReport` JSON) and `FIX_PLAN_BACKEND=nexum` (posting to Nexum Host instead of spawning `opencode`).
3. Update `agentic-rails-pack/mcp/permissions.yml` to classify the 10 missing `rfe_*` tools.
4. Once parity is verified on real Rails repos, flip defaults to `external` + `nexum`.
