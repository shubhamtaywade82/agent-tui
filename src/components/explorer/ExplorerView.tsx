import React, { useState } from 'react';
import { Box, Text, useInput } from '@nemesis-oss/termina-core';
import { DiffView } from '@nemesis-oss/termina-ui';
import { appTokens } from '../../theme.js';
import type { DesignTokens } from '../../design/tokens.js';
import { Card, StatusPill, type PillTone } from '../primitives/index.js';

export type ExplorerTab = 'files' | 'graph' | 'diff' | 'quality';

export interface ExplorerFileEntry {
  readonly path: string;
  readonly kind: 'file' | 'dir';
}

export interface GraphEdge {
  readonly from: string;
  readonly to: string;
  readonly confidence: 'explicit' | 'inferred';
  readonly citation?: string;
}

export interface QualityProviderStatus {
  readonly provider: string;
  readonly status: 'ok' | 'disabled' | 'unavailable' | 'failed';
  readonly findings?: number;
  readonly note?: string;
}

export interface ExplorerViewProps {
  initialTab?: ExplorerTab;
  files?: readonly ExplorerFileEntry[];
  edges?: readonly GraphEdge[];
  diffPatch?: string;
  qualityProviders?: readonly QualityProviderStatus[];
  freshness?: string;
  width?: number;
  isActive?: boolean;
  tokens?: DesignTokens;
}

const TABS: ReadonlyArray<{ key: ExplorerTab; label: string }> = [
  { key: 'files', label: 'Files' },
  { key: 'graph', label: 'Graph' },
  { key: 'diff', label: 'Diff' },
  { key: 'quality', label: 'Quality' },
];

function qualityTone(status: QualityProviderStatus['status']): PillTone {
  switch (status) {
    case 'ok': return 'success';
    case 'disabled': return 'queued';
    case 'unavailable': return 'unavailable';
    case 'failed': return 'error';
  }
}

export const ExplorerView: React.FC<ExplorerViewProps> = ({
  initialTab = 'files',
  files = [],
  edges = [],
  diffPatch = '',
  qualityProviders = [],
  freshness,
  width = 96,
  isActive = true,
  tokens = appTokens,
}) => {
  const [tab, setTab] = useState<ExplorerTab>(initialTab);

  useInput(
    (input) => {
      if (input === '1') setTab('files');
      else if (input === '2') setTab('graph');
      else if (input === '3') setTab('diff');
      else if (input === '4') setTab('quality');
    },
    { isActive },
  );

  const header = (
    <Box flexDirection="row" justifyContent="space-between" width={width}>
      <Box flexDirection="row" gap={2}>
        <Text bold color={tokens.colors.primary}>EXPLORER</Text>
        {TABS.map((t, i) => (
          <Box key={t.key} onClick={() => setTab(t.key)}>
            <Text bold={tab === t.key} color={tab === t.key ? tokens.colors.secondary : tokens.colors.textMuted}>
              {`[${i + 1}] ${t.label}`}
            </Text>
          </Box>
        ))}
      </Box>
      {freshness ? <Text color={tokens.colors.textMuted}>{`cache: ${freshness}`}</Text> : null}
    </Box>
  );

  return (
    <Box flexDirection="column" gap={1} width={width}>
      {header}
      {tab === 'files' ? (
        <Card title="Workspace Files" meta={`${files.length}`} width={width} tokens={tokens}>
          {files.length === 0 ? (
            <Text color={tokens.colors.textMuted}>(no files indexed)</Text>
          ) : (
            files.map((f) => (
              <Text key={f.path} color={f.kind === 'dir' ? tokens.colors.secondary : tokens.colors.textPrimary}>
                {`${f.kind === 'dir' ? '▸' : '·'} ${f.path}`}
              </Text>
            ))
          )}
        </Card>
      ) : null}

      {tab === 'graph' ? (
        <Card title="Architecture Graph" meta={`${edges.length} edges`} width={width} tokens={tokens}>
          {edges.length === 0 ? (
            <Text color={tokens.colors.textMuted}>(no graph edges loaded)</Text>
          ) : (
            edges.map((e, idx) => {
              const isExplicit = e.confidence === 'explicit';
              const arrow = isExplicit ? '───▶' : '- - ▶';
              const tag = isExplicit ? (e.citation ? ` (${e.citation})` : '') : ' [inferred]';
              return (
                <Text key={`${e.from}-${e.to}-${idx}`} color={isExplicit ? tokens.colors.textPrimary : tokens.colors.textMuted}>
                  {`${e.from} ${arrow} ${e.to}${tag}`}
                </Text>
              );
            })
          )}
        </Card>
      ) : null}

      {tab === 'diff' ? (
        <Card title="Patch Review" width={width} tokens={tokens}>
          {diffPatch ? (
            <DiffView patch={diffPatch} />
          ) : (
            <Text color={tokens.colors.textMuted}>(no pending diff)</Text>
          )}
        </Card>
      ) : null}

      {tab === 'quality' ? (
        <Card title="Quality Providers" meta={`${qualityProviders.length}`} width={width} tokens={tokens}>
          {qualityProviders.length === 0 ? (
            <Text color={tokens.colors.textMuted}>(no quality report loaded)</Text>
          ) : (
            qualityProviders.map((q) => {
              const detail = [
                q.findings !== undefined ? `findings: ${q.findings}` : undefined,
                q.note,
              ].filter(Boolean).join(' · ');
              return (
                <Box key={q.provider} flexDirection="row" justifyContent="space-between">
                  <StatusPill tone={qualityTone(q.status)} label={`${q.provider}: ${q.status}`} tokens={tokens} />
                  {detail ? <Text color={tokens.colors.textMuted}>{detail}</Text> : null}
                </Box>
              );
            })
          )}
        </Card>
      ) : null}
    </Box>
  );
};
