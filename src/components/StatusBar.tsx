import React, { useState, useEffect } from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { ProgressBar } from './ui/progress-bar/index.js';
import { StatusIndicator } from './ui/status-indicator/index.js';
import { Gauge } from './ui/gauge/index.js';
import { Divider } from './ui/divider/index.js';
import { WorkersPanel } from './WorkersPanel.js';
import { OllamaClient } from '@nemesis-oss/ollama-sdk';
import type { ProviderName } from '../config.js';
import { rawOpenCode, type LLMProvider } from '../providers.js';

interface LoadedModelInfo {
  name: string;
  sizeVramMB: number;
}

interface StatusBarProps {
  client: OllamaClient | null;
  provider?: LLMProvider | null;
  providerName?: ProviderName;
  tokenCount: number;
  theme?: any;
  width?: number;
}

const StatusBar: React.FC<StatusBarProps> = ({ client, provider, providerName = 'ollama', tokenCount, theme, width }) => {
  const [memoryUsage, setMemoryUsage] = useState(0);
  const [quotaUsed, setQuotaUsed] = useState(0);
  const [loadedModels, setLoadedModels] = useState<LoadedModelInfo[]>([]);
  const [ocWindows, setOcWindows] = useState<Array<{ key: string; summary: string }>>([]);
  const isRemote = providerName !== 'ollama';
  const oc = isRemote && providerName === 'opencode' ? rawOpenCode() : null;
  const pool = oc ? oc.poolStatus() : [];

  useEffect(() => {
    if (!oc) return;
    let active = true;
    const pollUsage = async () => {
      try {
        const snapshots = await oc.usage();
        if (!active) return;
        const rows = snapshots.map((s) => {
          const u = s.usage?.usage;
          if (!u) return { key: s.key, summary: s.error ? 'usage unavailable' : 'no data' };
          return { key: s.key, summary: `5h:${u.rolling.percent}% wk:${u.weekly.percent}% mo:${u.monthly.percent}%` };
        });
        setOcWindows(rows);
        const maxPct = Math.max(0, ...snapshots.map((s) => s.usage?.usage?.monthly.percent ?? 0));
        setQuotaUsed(Math.min(100, maxPct));
      } catch {
        // Ignore transient usage poll error in UI.
      }
    };
    void pollUsage();
    const t = setInterval(pollUsage, 30_000);
    return () => { active = false; clearInterval(t); };
  }, [oc]);

  useEffect(() => {
    if (!client) return;

    const checkMetrics = async () => {
      try {
        const ps = await client.ps();
        const models = (ps.models ?? []).map((m) => ({
          name: m.name ?? m.model ?? 'unknown',
          sizeVramMB: (m.size_vram ?? 0) / 1024 / 1024,
        }));
        setLoadedModels(models);
        const totalMemory = models.reduce((acc, m) => acc + m.sizeVramMB, 0);
        setMemoryUsage(totalMemory);
      } catch {
        // Suppress transient poll error when client is unready
      }
    };

    void checkMetrics();
    const interval = setInterval(checkMetrics, 5000);
    return () => clearInterval(interval);
  }, [client]);

  const maxVramGB = memoryUsage > 4096 ? 8 : 4;
  const vramPercent = Math.min(100, (memoryUsage / (maxVramGB * 1024)) * 100);

  return (
    <Box flexDirection="column" width={width}>
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" paddingX={1}>
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text bold color={theme?.colors?.primary ?? 'cyan'}>
            {isRemote ? `Provider (${providerName}):` : 'Ollama Node:'}
          </Text>
          <StatusIndicator
            status={client || provider ? 'online' : 'offline'}
            label={client || provider ? 'Connected' : 'Disconnected'}
            theme={theme}
          />
        </Box>

        <Box>
          <Text color="gray">
            Tokens Processed: <Text color="white" bold>{tokenCount}</Text>
          </Text>
        </Box>

        <Box>
          <Text color="gray">
            Total VRAM: <Text color="white" bold>{memoryUsage.toFixed(1)} MB</Text>
          </Text>
        </Box>
      </Box>

      <Divider title="Subagent Workers" width={width} theme={theme} />
      <WorkersPanel width={width ?? 80} />

      <Divider width={width} theme={theme} />

      <Box flexDirection="row" justifyContent="space-between" alignItems="center" paddingX={1}>
        <ProgressBar
          value={vramPercent}
          label={`VRAM (${maxVramGB}GB):`}
          width={24}
          theme={theme}
        />
        <Gauge
          value={quotaUsed}
          max={100}
          label="Quota:"
          width={14}
          theme={theme}
        />
      </Box>

      <Divider title={oc ? 'OpenCode API Key Pool' : 'Loaded Models in VRAM'} width={width} theme={theme} />

      <Box flexDirection="column" paddingX={1}>
        {oc ? (
          pool.map((s) => {
            const win = ocWindows.find((w) => w.key === s.id)?.summary;
            return (
              <Box key={s.id} flexDirection="row" justifyContent="space-between">
                <Text color="white">• {s.id}{win ? `  (${win})` : ''}</Text>
                <Text color={s.disabled ? 'red' : s.coolingDown ? 'yellow' : 'green'}>
                  {s.disabled ? 'disabled' : s.coolingDown ? 'cooldown' : `ready (in-flight: ${s.inFlight})`}
                </Text>
              </Box>
            );
          })
        ) : loadedModels.length === 0 ? (
          <Text color="gray" dimColor>  {isRemote ? 'Remote provider — no local VRAM usage.' : 'No models currently resident in VRAM.'}</Text>
        ) : (
          loadedModels.map((m, idx) => (
            <Box key={idx} flexDirection="row" justifyContent="space-between">
              <Text color="white">• {m.name}</Text>
              <Text color="cyan">{m.sizeVramMB.toFixed(1)} MB</Text>
            </Box>
          ))
        )}
      </Box>

      <Divider title="Subagent Workers" width={width} theme={theme} />
      <WorkersPanel width={width ?? 80} />

      <Divider width={width} theme={theme} />

      <Box paddingX={1}>
        <Text color="gray" dimColor>
          Navigation: [Ctrl+T], [Esc], or [1] to return to Chat
        </Text>
      </Box>
    </Box>
  );
};

export default StatusBar;