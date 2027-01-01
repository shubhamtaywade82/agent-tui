/**
 * Compact mission progress strip — renders live task progress from the task
 * runtime without inventing state. Hidden automatically when no tasks exist.
 */
import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { getTaskRuntime } from '../tasks.js';

interface MissionBarProps {
  width: number;
}

export const MissionBar: React.FC<MissionBarProps> = ({ width }) => {
  let tasks: ReturnType<ReturnType<typeof getTaskRuntime>['listTasks']> = [];
  try { tasks = getTaskRuntime().listTasks(); } catch { return null; }
  if (!tasks.length) return null;

  const done = tasks.filter((t) => t.status === 'completed').length;
  const blocked = tasks.filter((t) => t.status === 'blocked').length;
  const active = tasks.find((t) => t.status === 'in_progress');
  const pct = Math.round((done / tasks.length) * 100);
  const label = active ? `▸ ${active.id}: ${active.title}` : blocked ? `⚠ ${blocked} blocked` : 'All tasks ready/done';

  return (
    <Box width={width} paddingX={1} flexDirection="row" justifyContent="space-between">
      <Text color="cyan">
        Mission: <Text color="white" bold>{done}/{tasks.length}</Text> ({pct}%) <Text color="gray">• {label.slice(0, Math.max(12, width - 34))}</Text>
      </Text>
      <Text color={done === tasks.length ? 'green' : blocked ? 'yellow' : 'gray'}>
        {done === tasks.length ? 'DONE' : blocked ? 'BLOCKED' : 'ACTIVE'}
      </Text>
    </Box>
  );
};
