import React, { useState, useEffect } from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { Divider, Sparkline } from '@nemesis-oss/termina-ui';
import { Card, MetricTile, StatusPill } from './primitives/index.js';
import { WorkersPanel } from './WorkersPanel.js';
import {
  classifyCostCap,
  formatPoolWindow,
  pushHistorySample,
  summarizeVram,
  type PoolWindowRow,
} from './observatory/telemetry.js';
import { appTokens } from '../theme.js';
import { OllamaClient } from '@nemesis-oss/ollama-sdk';
import type { ProviderName } from '../config.js';
import { rawOpenCode, type LLMProvider } from '../providers.js';
import type { ActivityProjection, TranscriptEvent } from '../transcript/index.js';
import { CockpitObservatoryView } from './cockpit/CockpitViews.js';

interface LoadedModelInfo {
  name: string;
  sizeVramMB: number;
}

interface StatusBarProps {
  client: OllamaClient | null;
  provider?: LLMProvider | null;
  providerName?: ProviderName;
  tokenCount: number;
  costCapUsd?: number;
  theme?: any;
  width?: number;
  isActive?: boolean;
  projection?: ActivityProjection;
  events?: readonly TranscriptEvent[];
  chainHash?: string;
  journalSeq?: number;
  onSelectActivity?: (activityId: string) => void;
}

const StatusBar: React.FC<StatusBarProps> = ({
  client,
  provider,
  providerName = 'ollama',
  tokenCount,
  costCapUsd = Number.POSITIVE_INFINITY,
  width = 96,
  isActive = true,
  projection,
  events = [],
  chainHash = '00000000',
  journalSeq = 0,
  onSelectActivity,
}) => {
  const [loadedModels, setLoadedModels] = useState<LoadedModelInfo[]>([]);
  const [vramHistory, setVramHistory] = useState<number[]>([]);
  const [ocWindows, setOcWindows] = useState<PoolWindowRow[]>([]);
  const isRemote = providerName !== 'ollama';
  const oc = isRemote && providerName === 'opencode' ? rawOpenCode() : null;
  const pool = oc ? oc.poolStatus() : [];

  useEffect(() => {
    if (!isActive || !oc) return;
    let mounted = true;
    const pollUsage = async () => {
      try {
        const snapshots = await oc.usage();
        if (!mounted) return;
        setOcWindows(snapshots.map((s) => formatPoolWindow(s, 6)));
      } catch {
        if (!mounted) return;
        setOcWindows(pool.map((s) => formatPoolWindow({ key: s.id, error: new Error('poll failed') }, 6)));
      }
    };
    void pollUsage();
    const timer = setInterval(pollUsage, 30_000);
    return () => { mounted = false; clearInterval(timer); };
  }, [isActive, oc]);

  useEffect(() => {
    if (!isActive || !client) return;
    let mounted = true;
    const checkMetrics = async () => {
      try {
        const ps = await client.ps();
        if (!mounted) return;
        const models = (ps.models ?? []).map((m) => ({
          name: m.name ?? m.model ?? 'unknown',
          sizeVramMB: (m.size_vram ?? 0) / 1024 / 1024,
        }));
        setLoadedModels(models);
        const totalMB = models.reduce((acc, m) => acc + m.sizeVramMB, 0);
        setVramHistory((prev) => pushHistorySample(prev, Math.round(totalMB), 20));
      } catch {
        // Keep previous sample; poll retries automatically while active.
      }
    };
    void checkMetrics();
    const timer = setInterval(checkMetrics, 5_000);
    return () => { mounted = false; clearInterval(timer); };
  }, [isActive, client]);

  const vram = summarizeVram(loadedModels, isRemote);
  const costCap = classifyCostCap(costCapUsd, !isRemote);
  const tileWidth = Math.max(20, Math.floor((width - 4) / 3));
  const connected = Boolean(client || provider);

  return (
    <Box flexDirection="column" width={width} paddingX={1}>
      <Box flexDirection="row" justifyContent="space-between" alignItems="center">
        <Text bold color={appTokens.colors.primary}>
          {`OBSERVATORY · ${providerName}`}
        </Text>
        <StatusPill
          tone={connected ? 'success' : 'error'}
          label={connected ? 'Connected' : 'Disconnected'}
          tokens={appTokens}
        />
      </Box>

      <Box flexDirection="row" gap={1} marginTop={1}>
        <MetricTile
          label="Session Tokens"
          value={tokenCount.toLocaleString()}
          state="estimated"
          detail="char/4 estimate"
          width={tileWidth}
          tokens={appTokens}
        />
        <MetricTile
          label="VRAM Usage"
          value={vram.label}
          state={vram.state}
          detail={vram.state === 'live' ? `${loadedModels.length} resident` : 'no local GPU'}
          width={tileWidth}
          tokens={appTokens}
        />
        <MetricTile
          label="Cost Cap Posture"
          value={costCap.mode === 'unbounded_warning' ? 'UNBOUNDED' : costCap.mode === 'local_uncapped' ? '$0/tok' : costCap.label}
          detail={costCap.label}
          state="live"
          width={tileWidth}
          tokens={appTokens}
        />
      </Box>

      {costCap.mode === 'unbounded_warning' ? (
        <Box marginTop={1}>
          <StatusPill tone="warning" label={`Cloud budget: ${costCap.label}`} tokens={appTokens} />
        </Box>
      ) : null}

      {vramHistory.length > 1 ? (
        <Card title="VRAM History (MB)" width={Math.max(24, width - 2)} tokens={appTokens}>
          <Sparkline data={vramHistory} width={Math.min(40, width - 8)} />
        </Card>
      ) : null}

      <Box marginTop={1}>
        <Divider title={oc ? 'OpenCode API Key Pool' : 'Loaded Models in VRAM'} />
      </Box>
      <Box flexDirection="column">
        {oc ? (
          pool.map((s) => {
            const win = ocWindows.find((w) => w.key === s.id);
            const stateTone = s.disabled ? 'error' : s.coolingDown ? 'warning' : 'success';
            const stateLabel = s.disabled ? 'disabled' : s.coolingDown ? 'cooldown' : `ready (in:${s.inFlight})`;
            return (
              <Box key={s.id} flexDirection="row" justifyContent="space-between">
                <Box flexDirection="row" gap={1}>
                  <Text color={appTokens.colors.textPrimary}>{`• ${s.id}`}</Text>
                  {win?.state === 'unavailable' ? (
                    <StatusPill tone="unavailable" label={win.summary} tokens={appTokens} />
                  ) : win?.state === 'live' ? (
                    <Text color={appTokens.colors.textMuted}>{win.summary}</Text>
                  ) : (
                    <StatusPill tone="unavailable" label="no data" tokens={appTokens} />
                  )}
                </Box>
                <StatusPill tone={stateTone} label={stateLabel} tokens={appTokens} />
              </Box>
            );
          })
        ) : loadedModels.length === 0 ? (
          <Text color={appTokens.colors.textMuted}>
            {isRemote ? 'Remote provider — no local VRAM usage.' : 'No models currently resident in VRAM.'}
          </Text>
        ) : (
          loadedModels.map((m) => (
            <Box key={m.name} flexDirection="row" justifyContent="space-between">
              <Text color={appTokens.colors.textPrimary}>{`• ${m.name}`}</Text>
              <Text color={appTokens.colors.secondary}>{`${m.sizeVramMB.toFixed(1)} MB`}</Text>
            </Box>
          ))
        )}
      </Box>

      <Box marginTop={1}>
        <Divider title="Subagent Workers" />
      </Box>
      <WorkersPanel width={Math.max(20, width - 2)} isActive={isActive} />

      {projection ? (
        <Box marginTop={1} flexDirection="column">
          <Divider title="Live Run Waterfall & Throughput" />
          <CockpitObservatoryView
            projection={projection}
            events={events}
            chainHash={chainHash}
            journalSeq={journalSeq}
            width={Math.max(24, width - 2)}
            onSelectActivity={onSelectActivity}
          />
        </Box>
      ) : null}

      <Box marginTop={1}>
        <Text color={appTokens.colors.textMuted}>
          Navigation: [Ctrl+K] Command Palette · [Ctrl+T] Switch View · [Alt+1] Chat
        </Text>
      </Box>
    </Box>
  );
};

export default StatusBar;
