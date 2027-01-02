export interface VramModelEntry {
  readonly name: string;
  readonly sizeVramMB: number;
}

export interface VramSummary {
  readonly usedMB: number;
  readonly state: 'live' | 'na';
  readonly label: string;
}

export interface PoolUsageSnapshot {
  readonly key: string;
  readonly error?: unknown;
  readonly usage?: {
    readonly usage?: {
      readonly rolling: { readonly percent: number };
      readonly weekly: { readonly percent: number };
      readonly monthly: { readonly percent: number };
    };
  };
}

export interface PoolWindowRow {
  readonly key: string;
  readonly state: 'live' | 'unavailable' | 'no_data';
  readonly rollingPct?: number;
  readonly weeklyPct?: number;
  readonly monthlyPct?: number;
  readonly summary: string;
}

export interface CostCapStatus {
  readonly mode: 'local_uncapped' | 'unbounded_warning' | 'capped';
  readonly label: string;
}

export function summarizeVram(models: readonly VramModelEntry[], isRemote: boolean): VramSummary {
  if (isRemote) {
    return { usedMB: 0, state: 'na', label: 'n/a (remote)' };
  }
  const usedMB = models.reduce((acc, m) => acc + Math.max(0, m.sizeVramMB), 0);
  return { usedMB, state: 'live', label: `${usedMB.toFixed(1)} MB` };
}

export function renderMiniBar(percent: number, width = 8): string {
  const safeWidth = Math.max(1, width);
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * safeWidth);
  return `${'█'.repeat(filled)}${'░'.repeat(Math.max(0, safeWidth - filled))}`;
}

export function formatPoolWindow(snapshot: PoolUsageSnapshot, barWidth = 6): PoolWindowRow {
  const u = snapshot.usage?.usage;
  if (!u) {
    if (snapshot.error) {
      return { key: snapshot.key, state: 'unavailable', summary: 'usage unavailable' };
    }
    return { key: snapshot.key, state: 'no_data', summary: 'no data' };
  }
  const r = u.rolling.percent;
  const w = u.weekly.percent;
  const m = u.monthly.percent;
  return {
    key: snapshot.key,
    state: 'live',
    rollingPct: r,
    weeklyPct: w,
    monthlyPct: m,
    summary: `5h ${renderMiniBar(r, barWidth)} ${r}%  wk ${renderMiniBar(w, barWidth)} ${w}%  mo ${renderMiniBar(m, barWidth)} ${m}%`,
  };
}

export function classifyCostCap(capUsd: number, isLocalZeroCost: boolean): CostCapStatus {
  if (Number.isFinite(capUsd)) {
    return { mode: 'capped', label: `cap $${capUsd.toFixed(2)}` };
  }
  if (isLocalZeroCost) {
    return { mode: 'local_uncapped', label: 'local ($0/tok — no cap needed)' };
  }
  return { mode: 'unbounded_warning', label: 'UNBOUNDED (cap disabled)' };
}

export function pushHistorySample(history: readonly number[], sample: number, maxLen = 24): number[] {
  const cap = Math.max(1, maxLen);
  const next = [...history, sample];
  return next.length > cap ? next.slice(next.length - cap) : next;
}
