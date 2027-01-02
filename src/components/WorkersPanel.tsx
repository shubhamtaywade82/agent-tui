/**
 * Multi-agent supervision panel — displays live local subagent workers and
 * lets the operator cancel running ones. Contains zero orchestration logic.
 */
import React, { useEffect, useState } from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { cancelWorker, listActiveWorkers, type ActiveWorkerSnapshot } from '../toolbox/subagents.js';

interface WorkersPanelProps {
  width: number;
  isActive?: boolean;
}

const COLOR_BY_STATUS: Record<ActiveWorkerSnapshot['status'], string> = {
  queued: 'gray',
  running: 'cyan',
  completed: 'green',
  failed: 'red',
  cancelled: 'yellow',
};

export const WorkersPanel: React.FC<WorkersPanelProps> = ({ width, isActive = true }) => {
  const [workers, setWorkers] = useState<ActiveWorkerSnapshot[]>(() => listActiveWorkers());

  useEffect(() => {
    if (!isActive) return;
    setWorkers(listActiveWorkers());
    const timer = setInterval(() => setWorkers(listActiveWorkers()), 1000);
    return () => clearInterval(timer);
  }, [isActive]);

  if (!workers.length) {
    return (
      <Box width={width} paddingX={1}>
        <Text color="gray" dimColor>  No subagent workers have run in this session.</Text>
      </Box>
    );
  }

  return (
    <Box width={width} flexDirection="column" paddingX={1}>
      {workers.slice(0, 8).map((w) => {
        const end = w.finishedAt ?? Date.now();
        const secs = ((end - w.startedAt) / 1000).toFixed(1);
        return (
          <Box key={w.id} flexDirection="row" justifyContent="space-between">
            <Text>
              <Text color={COLOR_BY_STATUS[w.status]}>● </Text>
              <Text color="white">{w.id}</Text>
              <Text color="gray"> [{w.model ?? 'auto'}] {secs}s</Text>
            </Text>
            <Box onClick={() => { if (w.status === 'running') { cancelWorker(w.id); setWorkers(listActiveWorkers()); } }}>
              <Text color={COLOR_BY_STATUS[w.status]}>
                {w.status === 'running' ? 'running [click to cancel]' : w.status}
              </Text>
            </Box>
          </Box>
        );
      })}
    </Box>
  );
};
