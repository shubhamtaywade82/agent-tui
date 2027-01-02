/**
 * src/components/cockpit/ArtifactModal.tsx
 *
 * Full-output / full-diff pager modal so long tool outputs never flood the
 * main timeline.
 */
import React from 'react';
import { Box, Text, useInput } from '@nemesis-oss/termina-core';
import { appAccents } from '../../theme.js';

export interface ArtifactModalProps {
  readonly title: string;
  readonly content: string;
  readonly width: number;
  readonly height: number;
  readonly isActive?: boolean;
  readonly onClose: () => void;
  readonly onCopy?: () => void;
}

export const ArtifactModal: React.FC<ArtifactModalProps> = ({
  title,
  content,
  width,
  height,
  isActive = true,
  onClose,
  onCopy,
}) => {
  useInput(
    (_input, key) => {
      if (key.escape) onClose();
    },
    { isActive },
  );

  const lines = content.split('\n');
  const maxLines = Math.max(4, height - 6);
  const shown = lines.slice(0, maxLines);
  const truncated = lines.length > maxLines;

  return (
    <Box
      flexDirection="column"
      width={Math.min(width, 110)}
      height={height}
      borderStyle="double"
      borderColor={appAccents.amber}
      paddingX={1}
    >
      <Box flexDirection="row" justifyContent="space-between">
        <Text bold color={appAccents.amber}>{`┤ ${title} ├`}</Text>
        <Box flexDirection="row" gap={2}>
          {onCopy ? <Box onClick={onCopy}><Text color={appAccents.cyan}>[COPY]</Text></Box> : null}
          <Box onClick={onClose}><Text color={appAccents.red}>[✕ ESC]</Text></Box>
        </Box>
      </Box>
      <Box flexDirection="column" flexGrow={1}>
        {shown.map((line, i) => (
          <Text key={i} wrap="truncate-end">{line}</Text>
        ))}
        {truncated ? <Text dimColor>{`… ${lines.length - maxLines} more lines`}</Text> : null}
      </Box>
    </Box>
  );
};
