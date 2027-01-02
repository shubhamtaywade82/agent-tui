import { getHealth, listGoals, listRuns, supervisorBaseUrl, supervisorGet } from '../cli-supervisor.js';
import { classifyCostCap, type CostCapStatus } from '../components/observatory/telemetry.js';

export type TelemetrySectionState = 'ok' | 'auth_error' | 'error';

export interface TelemetrySection<T> {
  readonly state: TelemetrySectionState;
  readonly data: T;
  readonly message?: string;
}

export interface TelemetryRunRow {
  readonly runId: string;
  readonly status: string;
  readonly intent?: string;
  readonly updatedAt: string;
}

export interface TelemetryGoalRow {
  readonly goalId: string;
  readonly status: string;
  readonly title: string;
  readonly taskCount?: number;
}

export interface TelemetryMetricsSummary {
  readonly runsTotal: number;
  readonly runsSucceeded: number;
  readonly runsFailed: number;
  readonly toolCallsTotal: number;
  readonly toolCallsSimulated: number;
  readonly safetyViolations: number;
  readonly latencyAvgMs: number;
}

export interface RuntimeTelemetrySnapshot {
  readonly endpoint: string;
  readonly healthy: boolean;
  readonly retrievalMode?: string;
  readonly runCap: CostCapStatus;
  readonly goalCap: CostCapStatus;
  readonly runs: TelemetrySection<TelemetryRunRow[]>;
  readonly goals: TelemetrySection<TelemetryGoalRow[]>;
  readonly metrics: TelemetrySection<TelemetryMetricsSummary | null>;
}

export interface RuntimeTelemetrySource {
  readonly kind: 'supervisor' | 'nexum';
  readonly endpoint: string;
  snapshot(): Promise<RuntimeTelemetrySnapshot>;
}

export interface SupervisorClientDeps {
  endpoint: string;
  getHealth: () => Promise<{
    ok: boolean;
    retrievalMode?: string;
    costBudget?: { maxCostPerRunUsd: number; maxCostPerGoalUsd: number };
  }>;
  listRuns: (limit?: number) => Promise<{ runs: TelemetryRunRow[] }>;
  listGoals: (limit?: number) => Promise<{ goals: TelemetryGoalRow[] }>;
  getMetrics: () => Promise<TelemetryMetricsSummary>;
}

function classifyError(err: unknown): { state: 'auth_error' | 'error'; message: string } {
  const message = err instanceof Error ? err.message : String(err);
  const isAuth = /HTTP\s*(401|403)\b|unauthorized|forbidden/i.test(message);
  return { state: isAuth ? 'auth_error' : 'error', message };
}

async function fetchSection<T>(fn: () => Promise<T>, empty: T): Promise<TelemetrySection<T>> {
  try {
    return { state: 'ok', data: await fn() };
  } catch (err) {
    const info = classifyError(err);
    return { state: info.state, data: empty, message: info.message };
  }
}

export function createSupervisorTelemetrySource(deps?: Partial<SupervisorClientDeps>): RuntimeTelemetrySource {
  const endpoint = deps?.endpoint ?? supervisorBaseUrl();
  const loadHealth = deps?.getHealth ?? getHealth;
  const loadRuns = deps?.listRuns ?? ((limit = 8) => listRuns(limit));
  const loadGoals = deps?.listGoals ?? ((limit = 8) => listGoals(limit));
  const loadMetrics = deps?.getMetrics ?? (() => supervisorGet<TelemetryMetricsSummary>('/v1/metrics'));

  return {
    kind: 'supervisor',
    endpoint,
    async snapshot(): Promise<RuntimeTelemetrySnapshot> {
      const h = await loadHealth();
      const runCapUsd = h.costBudget?.maxCostPerRunUsd ?? Number.POSITIVE_INFINITY;
      const goalCapUsd = h.costBudget?.maxCostPerGoalUsd ?? Number.POSITIVE_INFINITY;
      const [runs, goals, metrics] = await Promise.all([
        fetchSection(async () => (await loadRuns(8)).runs, [] as TelemetryRunRow[]),
        fetchSection(async () => (await loadGoals(8)).goals, [] as TelemetryGoalRow[]),
        fetchSection(loadMetrics, null as TelemetryMetricsSummary | null),
      ]);
      return {
        endpoint,
        healthy: h.ok,
        retrievalMode: h.retrievalMode,
        runCap: classifyCostCap(runCapUsd, false),
        goalCap: classifyCostCap(goalCapUsd, false),
        runs,
        goals,
        metrics,
      };
    },
  };
}
