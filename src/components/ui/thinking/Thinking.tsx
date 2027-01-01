import React, { useState, useEffect } from 'react';
import { Box, Text, useInput, useStdin } from '@nemesis-oss/termina-core';
import { darkTheme } from '../_core.js';
import type { InkUITheme } from '../_core.js';

export interface ThinkingProps {
  /** Thought chain text content */
  children: string;
  /** Whether the model is actively thinking/streaming */
  isStreaming?: boolean;
  /** Duration in seconds. If omitted while streaming, counts elapsed time. */
  durationSeconds?: number;
  /** Estimated token count of the reasoning trace */
  tokenCount?: number;
  /** Whether the thought text is initially visible */
  defaultExpanded?: boolean;
  /** Controlled expansion — overrides internal state when provided. */
  expanded?: boolean;
  /** Called when the header is clicked (mouse) or toggled via Enter/Space. */
  onToggle?: () => void;
  /** Whether keyboard toggling is active */
  focus?: boolean;
  theme?: InkUITheme;
}

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

function formatTokens(count?: number): string {
  if (count === undefined) return '';
  return count >= 1000 ? `(${(count / 1000).toFixed(1)}k tokens)` : `(${count} tokens)`;
}

function useElapsedTime(isStreaming: boolean, overrideSec?: number): number {
  const [elapsed, setElapsed] = useState(overrideSec ?? 0);
  useEffect(() => {
    if (!isStreaming || overrideSec !== undefined) return;
    const start = Date.now();
    const timer = setInterval(() => {
      setElapsed(Math.round((Date.now() - start) / 100) / 10);
    }, 100);
    return () => clearInterval(timer);
  }, [isStreaming, overrideSec]);
  return overrideSec ?? elapsed;
}

function useSpinnerFrame(isStreaming: boolean): string {
  const [frameIdx, setFrameIdx] = useState(0);
  useEffect(() => {
    if (!isStreaming) return;
    const timer = setInterval(() => {
      setFrameIdx((i) => (i + 1) % FRAMES.length);
    }, 80);
    return () => clearInterval(timer);
  }, [isStreaming]);
  return FRAMES[frameIdx] ?? '⠋';
}

export const Thinking: React.FC<ThinkingProps> = ({
  children,
  isStreaming = false,
  durationSeconds,
  tokenCount,
  defaultExpanded = false,
  expanded,
  onToggle,
  focus = true,
  theme = darkTheme,
}) => {
  const { isRawModeSupported } = useStdin();
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded);
  const isExpanded = expanded ?? internalExpanded;
  const elapsed = useElapsedTime(isStreaming, durationSeconds);
  const spinner = useSpinnerFrame(isStreaming);

  const toggle = () => {
    if (expanded === undefined) setInternalExpanded((prev) => !prev);
    onToggle?.();
  };

  useInput((input, key) => {
    if (!focus || !isRawModeSupported) return;
    if (key.return || input === ' ') toggle();
  });

  const icon = isStreaming ? spinner : (isExpanded ? '▾' : '▸');
  const iconColor = isStreaming ? theme.colors.primary : theme.colors.muted;
  const durationLabel = isStreaming || (durationSeconds !== undefined && durationSeconds > 0)
    ? `${elapsed.toFixed(1)}s`
    : undefined;
  const tokenLabel = tokenCount !== undefined && tokenCount > 0 ? `${tokenCount}t` : undefined;
  const meta = [durationLabel, tokenLabel].filter(Boolean).join(' · ');

  return (
    <Box flexDirection="column">
      <Box gap={1} onClick={onToggle}>
        <Text color={iconColor}>{icon}</Text>
        <Text color={theme.colors.primary} bold>
          {isStreaming ? 'Thinking' : 'Thought'}
        </Text>
        {meta ? <Text color={theme.colors.muted} dimColor>{`· ${meta}`}</Text> : null}
      </Box>
      {isExpanded ? (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={theme.colors.border}
          paddingX={1}
        >
          <Text color={theme.colors.muted}>{children}</Text>
        </Box>
      ) : null}
    </Box>
  );
};
