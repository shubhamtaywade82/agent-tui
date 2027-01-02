/**
 * src/hooks/useCockpitClock.ts
 *
 * Single shared timers for the cockpit: one 90ms braille-spinner frame ticker
 * and one 250ms/1s elapsed clock ticker. Cards read from these props rather
 * than spawning per-card setInterval timers.
 */
import { useEffect, useState } from 'react';
import { SPINNER_FRAMES } from '../design/tokens.js';

export function useSharedSpinner(active: boolean, intervalMs = 90): string {
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setIdx((p) => (p + 1) % SPINNER_FRAMES.length), intervalMs);
    return () => clearInterval(t);
  }, [active, intervalMs]);
  return SPINNER_FRAMES[idx] ?? '⠋';
}

export function useCockpitNow(active: boolean, intervalMs = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [active, intervalMs]);
  return now;
}

export function formatClockMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function formatMsDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m ${s}s`;
}

export function formatTimeHms(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatTimeHmsMs(ts: number): string {
  const d = new Date(ts);
  return `${formatTimeHms(ts)}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}
