import React, { useState, useEffect, useMemo } from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Box, Text, useInput, useWindowSize } from '@nemesis-oss/termina-core';
import { ThemeProvider, Badge } from '@nemesis-oss/termina-ui';
import { Divider } from './components/ui/divider/Divider.js';
import { Select } from './components/ui/select/index.js';
import { ClickableSelect } from './components/ui/clickable-select/index.js';
import { useListNavigation } from './components/ui/hooks/index.js';
import { Tabs, type Tab } from './components/ui/tabs/index.js';
import { Dialog } from './components/ui/dialog/index.js';
import { StatusPill } from './components/primitives/index.js';
import { CommandPalette, type PaletteItem } from './components/command-palette/index.js';
import Chat, { type ChatMessage, type CockpitSnapshot } from './components/Chat.js';
import StatusBar from './components/StatusBar.js';
import GenUIPanel from './components/GenUIPanel.js';
import { SupervisorPanel } from './components/SupervisorPanel.js';
import { ExplorerView, type ExplorerFileEntry } from './components/explorer/index.js';
import { MissionBar } from './components/MissionBar.js';
import { SessionStrip } from './components/cockpit/index.js';
import { useCockpitNow, formatTimeHms } from './hooks/useCockpitClock.js';
import { useOllama } from './hooks/useOllama.js';
import { appTerminaTheme, appTokens, myTheme } from './theme.js';
import {
  closeMcpServers,
  findSkillFile,
  getMcpStatus,
  loadAvailableSkills,
  loadUserConfig,
  saveUserConfig,
} from './tools.js';
import { isAutoMode } from './auto-mode.js';

export type ModalType = 'model' | 'clear' | 'skills' | 'palette' | null;

const TABS: Tab[] = [
  { key: 'chat', label: 'Chat' },
  { key: 'system', label: 'Observatory' },
  { key: 'genui', label: 'GenUI' },
  { key: 'supervisor', label: 'Supervisor' },
  { key: 'explorer', label: 'Explorer' },
];

const TAB_KEYS = ['chat', 'system', 'genui', 'supervisor', 'explorer'] as const;

function readWorkspaceFiles(): ExplorerFileEntry[] {
  try {
    return readdirSync(process.cwd(), { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.git') && e.name !== 'node_modules' && e.name !== 'dist')
      .map((e) => ({ path: e.name, kind: (e.isDirectory() ? 'dir' : 'file') as 'dir' | 'file' }))
      .sort((a, b) => (a.kind === b.kind ? a.path.localeCompare(b.path) : a.kind === 'dir' ? -1 : 1))
      .slice(0, 40);
  } catch {
    return [];
  }
}

function readGitDiff(): string {
  try {
    return execFileSync('git', ['diff', '--no-color'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).slice(0, 8000);
  } catch {
    return '';
  }
}

function readAppVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string };
    return pkg.version ? `v${pkg.version}` : 'unknown';
  } catch {
    return 'unknown';
  }
}

const APP_VERSION = readAppVersion();

function useGitBranch(): string {
  return useMemo(() => {
    try {
      return execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return '';
    }
  }, []);
}

const App: React.FC = () => {
  const autoMode = isAutoMode();
  const availableSkills = useMemo(() => loadAvailableSkills(), []);
  const gitBranch = useGitBranch();
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const saved = loadUserConfig();
    return saved.systemPrompt ? [{ role: 'system', content: saved.systemPrompt, timestamp: Date.now() }] : [];
  });
  const [isConnected, setIsConnected] = useState(false);
  const [activeTab, setActiveTab] = useState<string>('chat');
  const [activeModal, setActiveModal] = useState<ModalType>(null);
  const [mcpStatus, setMcpStatus] = useState(() => getMcpStatus());
  const [cockpit, setCockpit] = useState<CockpitSnapshot | null>(null);
  const nowMs = useCockpitNow(true, 1_000);

  const { client, provider, providerName, models, defaultModel, error, isLoading } = useOllama();
  const { columns, rows } = useWindowSize();
  const [selectedModel, setSelectedModel] = useState<string>(() =>
    providerName === 'ollama' ? loadUserConfig().model || '' : defaultModel,
  );

  const selectModel = (model: string) => {
    setSelectedModel(model);
    if (providerName === 'ollama') saveUserConfig({ model });
  };

  const modelNav = useListNavigation({
    length: models.length,
    onSelect: (i) => {
      const model = models[i];
      if (!model) return;
      selectModel(model);
      setActiveModal(null);
    },
    isActive: activeModal === 'model',
  });

  useEffect(() => {
    if (client || provider) setIsConnected(true);
    const syncMcp = () => setMcpStatus(getMcpStatus());
    syncMcp();
    const timer = setInterval(syncMcp, 5_000);
    return () => {
      clearInterval(timer);
      closeMcpServers().catch(() => undefined);
    };
  }, [client, provider]);

  useEffect(() => {
    if (models.length > 0 && (!selectedModel || !models.includes(selectedModel))) {
      const saved = providerName === 'ollama' ? loadUserConfig().model : undefined;
      const initial = saved && models.includes(saved)
        ? saved
        : (models.includes(defaultModel) ? defaultModel : models[0]!);
      setSelectedModel(initial);
    }
  }, [models, selectedModel, providerName, defaultModel]);

  useInput((input, key) => {
    if ((key.ctrl && input === 'k') || input === '\x0b') {
      setActiveModal((p) => (p === 'palette' ? null : 'palette'));
      return;
    }
    if (activeModal && key.escape) {
      setActiveModal(null);
      return;
    }
    if ((key.ctrl && input === 't') || input === '\x14') {
      setActiveModal(null);
      setActiveTab((prev) => TAB_KEYS[(TAB_KEYS.indexOf(prev as typeof TAB_KEYS[number]) + 1) % TAB_KEYS.length]!);
      return;
    }
    if ((key.ctrl && input === 'o') || input === '\x0f' || input === '\x1bOR') {
      if (models.length > 0) setActiveModal((p) => (p === 'model' ? null : 'model'));
      return;
    }
    if (key.meta && !activeModal) {
      const idx = Number(input) - 1;
      if (idx >= 0 && idx < TAB_KEYS.length) setActiveTab(TAB_KEYS[idx]!);
    }
  });

  const paletteItems = useMemo<PaletteItem[]>(() => {
    const viewItems: PaletteItem[] = TABS.map((t, i) => ({
      id: `view:${t.key}`,
      group: 'Views',
      label: t.label,
      shortcut: `Alt+${i + 1}`,
      onSelect: () => setActiveTab(t.key),
    }));
    const actionItems: PaletteItem[] = [
      { id: 'action:model', group: 'Actions', label: 'Switch Model', description: `Current: ${selectedModel || 'none'}`, shortcut: 'Ctrl+O', onSelect: () => setActiveModal('model') },
      { id: 'action:skills', group: 'Actions', label: 'Browse Skills', description: `${availableSkills.length} available`, onSelect: () => setActiveModal('skills') },
      { id: 'action:clear', group: 'Actions', label: 'Clear Chat History', onSelect: () => setActiveModal('clear') },
      ...(cockpit ? [
        { id: 'cockpit:pause', group: 'Actions' as const, label: cockpit.control.paused ? 'Resume Run' : 'Pause Run', shortcut: 'P', onSelect: cockpit.onPauseToggle },
        { id: 'cockpit:cancel', group: 'Actions' as const, label: 'Cancel Run (journal preserved)', onSelect: cockpit.onCancel },
        { id: 'cockpit:newrun', group: 'Actions' as const, label: 'New Run', onSelect: cockpit.onNewRun },
        { id: 'cockpit:replay', group: 'Actions' as const, label: 'Replay Saved Journal Session', onSelect: cockpit.onReplay },
        { id: 'cockpit:export-md', group: 'Actions' as const, label: 'Export Transcript (.md)', onSelect: cockpit.onExportMd },
        { id: 'cockpit:export-json', group: 'Actions' as const, label: 'Export Execution Journal (.json)', onSelect: cockpit.onExportJson },
      ] : []),
    ];
    const modelItems: PaletteItem[] = models.slice(0, 12).map((m) => ({
      id: `model:${m}`,
      group: 'Models',
      label: m,
      description: m === selectedModel ? 'active' : providerName,
      onSelect: () => selectModel(m),
    }));
    return [...viewItems, ...actionItems, ...modelItems];
  }, [availableSkills.length, cockpit, models, providerName, selectedModel]);

  const handleSendMessage = (
    userMessage?: string,
    assistantMessage?: string,
    thinking?: string,
    extra?: Partial<ChatMessage>,
  ) => {
    if (userMessage === '/clear') {
      setMessages([]);
      return;
    }
    setMessages((prev) => {
      const next: ChatMessage[] = [...prev];
      if (userMessage) next.push({ role: 'user', content: userMessage, timestamp: Date.now() });
      if (assistantMessage !== undefined || extra?.tool_calls || extra?.content !== undefined) {
        next.push({
          role: extra?.role ?? 'assistant',
          content: assistantMessage ?? extra?.content ?? '',
          timestamp: extra?.timestamp ?? Date.now(),
          thinking,
          tool_calls: extra?.tool_calls,
          tool_call_id: extra?.tool_call_id,
          model: extra?.model,
          durationMs: extra?.durationMs,
          thinkingMs: extra?.thinkingMs,
          tokens: extra?.tokens,
          skill: extra?.skill,
        });
      }
      return next;
    });
  };

  const tokenCount = useMemo(
    () => messages.reduce((acc, msg) => acc + (msg.tokens ?? Math.ceil(msg.content.length / 4)), 0),
    [messages],
  );
  const explorerData = useMemo(
    () => (activeTab === 'explorer' ? { files: readWorkspaceFiles(), diffPatch: readGitDiff() } : { files: [], diffPatch: '' }),
    [activeTab],
  );

  const mcpTone = mcpStatus.connected > 0
    ? 'success'
    : mcpStatus.enabled > 0
      ? 'queued'
      : 'unavailable';
  const mcpLabel = mcpStatus.enabled > 0
    ? `MCP ${mcpStatus.connected}/${mcpStatus.enabled}`
    : 'MCP off';

  const renderHeader = () => (
    <Box paddingX={1} width={columns} flexDirection="row" justifyContent="space-between" alignItems="center">
      <Box flexDirection="row" gap={2} alignItems="center">
        <Text bold color={appTokens.colors.primary}>{`⚡ TERMINA`}</Text>
        {columns >= 80 ? (
          <Tabs
            tabs={TABS}
            activeKey={activeTab}
            onChange={(tab) => { setActiveModal(null); setActiveTab(tab); }}
            variant="pills"
            focus={false}
            theme={myTheme}
          />
        ) : (
          <Text color={appTokens.colors.textMuted}>{TABS.find((t) => t.key === activeTab)?.label ?? activeTab}</Text>
        )}
      </Box>
      <Box flexDirection="row" gap={2} alignItems="center">
        <StatusPill tone={isConnected ? 'success' : 'error'} label={isConnected ? 'Online' : 'Offline'} tokens={appTokens} />
        <StatusPill tone={mcpTone} label={mcpLabel} tokens={appTokens} />
        {columns >= 120 && gitBranch ? <Badge color={appTokens.colors.secondary}>{gitBranch}</Badge> : null}
        {columns >= 120 ? (
          <Box onClick={() => setActiveModal((p) => (p === 'skills' ? null : 'skills'))}>
            <Text color={appTokens.colors.textMuted}>{`${availableSkills.length} skills`}</Text>
          </Box>
        ) : null}
        {autoMode ? <StatusPill tone="warning" label="AUTO" tokens={appTokens} /> : null}
        <Box onClick={() => { if (models.length > 0) setActiveModal((p) => (p === 'model' ? null : 'model')); }}>
          <Text color={appTokens.colors.secondary}>
            {`${providerName !== 'ollama' ? `${providerName}/` : ''}${selectedModel || 'none'}`}
          </Text>
        </Box>
        {columns >= 120 ? (
          <Text color={appTokens.colors.textMuted}>{formatTimeHms(nowMs)}</Text>
        ) : null}
        {columns >= 90 ? (
          <Box onClick={() => setActiveModal((p) => (p === 'palette' ? null : 'palette'))}>
            <Text color={appTokens.colors.textMuted}>[Ctrl+K]</Text>
          </Box>
        ) : null}
      </Box>
    </Box>
  );

  if (isLoading) {
    return (
      <ThemeProvider theme={appTerminaTheme}>
        <Box flexDirection="column" width={columns} height={rows}>
          <Box paddingX={1} width={columns}>
            <Text bold color={appTokens.colors.primary}>
              {'⚡ TERMINA '}
              <Text color={appTokens.colors.textMuted}>{APP_VERSION}</Text>
            </Text>
          </Box>
          <Divider />
          <Box flexGrow={1} alignItems="center" justifyContent="center" width={columns}>
            <StatusPill tone="active" label={`Initializing ${providerName} provider...`} tokens={appTokens} />
          </Box>
        </Box>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider theme={appTerminaTheme}>
      <Box flexDirection="column" width={columns}>
        {renderHeader()}
        {cockpit ? (
          <SessionStrip
            sessionName={gitBranch || 'local'}
            runNumber={cockpit.control.runNumber}
            providerName={providerName}
            modelName={selectedModel}
            planDone={cockpit.projection.plan.filter((t) => t.status === 'completed').length}
            planTotal={cockpit.projection.plan.length}
            queueLength={cockpit.control.queue.length}
            status={cockpit.control.status}
            elapsedMs={cockpit.projection.metrics.elapsedMs}
            width={columns}
          />
        ) : null}
        <Divider style="double" />

        {error ? (
          <Box paddingX={1} width={columns}>
            <StatusPill tone="error" label={`Provider error (${providerName}): ${error}`} tokens={appTokens} />
          </Box>
        ) : null}

        {activeModal ? (
          <Box height={rows - 4} width={columns} flexDirection="column" alignItems="center" justifyContent="center">
            {activeModal === 'palette' ? (
              <CommandPalette
                items={paletteItems}
                onClose={() => setActiveModal(null)}
                width={Math.min(72, columns - 4)}
                isActive={activeModal === 'palette'}
                tokens={appTokens}
              />
            ) : null}

            {activeModal === 'model' ? (
              <Box
                flexDirection="column"
                borderStyle="round"
                borderColor={appTokens.colors.borderFocus}
                paddingX={2}
                paddingY={1}
                width={Math.min(64, columns - 4)}
              >
                <Text bold color={appTokens.colors.primary}>{`Select ${providerName} Model`}</Text>
                <Text color={appTokens.colors.textMuted}>{`Current: ${selectedModel || 'none'}`}</Text>
                <Box marginTop={1}>
                  <ClickableSelect
                    options={models.map((m) => ({ label: m, value: m, icon: m === selectedModel ? '●' : '○' }))}
                    activeIndex={modelNav.activeIndex}
                    onActiveChange={modelNav.setActiveIndex}
                    onSelect={(value) => { selectModel(value); setActiveModal(null); }}
                    visibleOptionCount={6}
                    color={appTokens.colors.textPrimary}
                    theme={myTheme}
                  />
                </Box>
                <Box marginTop={1} onClick={() => setActiveModal(null)}>
                  <Text color={appTokens.colors.textMuted}>[↑/↓ Navigate • Enter/Click Select • Esc Close]</Text>
                </Box>
              </Box>
            ) : null}

            {activeModal === 'clear' ? (
              <Dialog
                isOpen={true}
                title="Clear Chat History"
                message="Are you sure you want to clear all chat messages?"
                actions={[{ label: 'Clear History', value: 'clear' }, { label: 'Cancel', value: 'cancel' }]}
                onAction={(a) => { if (a.value === 'clear') setMessages([]); setActiveModal(null); }}
                onDismiss={() => setActiveModal(null)}
                theme={myTheme}
              />
            ) : null}

            {activeModal === 'skills' ? (
              <Box
                flexDirection="column"
                borderStyle="round"
                borderColor={appTokens.colors.borderFocus}
                paddingX={2}
                paddingY={1}
                width={Math.min(74, columns - 4)}
              >
                <Text bold color={appTokens.colors.primary}>Engineering Skills</Text>
                <Text color={appTokens.colors.textMuted}>Select a skill to load into session instructions:</Text>
                <Box marginTop={1}>
                  <Select
                    items={availableSkills.map((s) => ({
                      label: `${s.name} [${s.pack}/${s.family}] - ${s.triggers.slice(0, 28) || 'standard'}`,
                      value: s.name,
                    }))}
                    onSelect={(item) => {
                      const file = findSkillFile(item.value);
                      if (file) {
                        setMessages((prev) => [
                          { role: 'system', content: `[Skill loaded: ${item.value}]\n\n${readFileSync(file, 'utf8')}`, timestamp: Date.now() },
                          ...prev,
                        ]);
                      }
                      setActiveModal(null);
                    }}
                    focus={true}
                    theme={myTheme}
                    maxVisible={6}
                  />
                </Box>
                <Box marginTop={1} onClick={() => setActiveModal(null)}>
                  <Text color={appTokens.colors.textMuted}>[↑/↓ Navigate • Enter Load Skill • Esc Close]</Text>
                </Box>
              </Box>
            ) : null}
          </Box>
        ) : (
          <>
            <Box display={activeTab === 'chat' ? 'flex' : 'none'} width={columns} flexDirection="column">
              <MissionBar width={columns} />
              <Chat
                client={client}
                provider={provider}
                providerName={providerName}
                messages={messages}
                onSendMessage={handleSendMessage}
                setMessages={setMessages}
                models={models}
                isConnected={isConnected}
                theme={myTheme}
                isActive={activeTab === 'chat'}
                columns={columns}
                rows={rows}
                selectedModel={selectedModel}
                onSelectModel={selectModel}
                isSelectingModel={Boolean(activeModal)}
                onOpenModal={(m) => setActiveModal(m)}
                autoMode={autoMode}
                onCockpitSnapshot={setCockpit}
              />
            </Box>
            <Box display={activeTab === 'system' ? 'flex' : 'none'} width={columns} flexDirection="column">
              <StatusBar
                client={client}
                provider={provider}
                providerName={providerName}
                tokenCount={tokenCount}
                theme={myTheme}
                width={columns}
                isActive={activeTab === 'system'}
                projection={cockpit?.projection}
                events={cockpit?.events}
                chainHash={cockpit?.chainHash}
                journalSeq={cockpit?.records.length ?? 0}
              />
            </Box>
            <Box display={activeTab === 'genui' ? 'flex' : 'none'} width={columns} flexDirection="column">
              <GenUIPanel
                width={columns}
                height={Math.max(6, rows - 4)}
                theme={myTheme}
                isActive={activeTab === 'genui'}
                projection={cockpit?.projection}
                records={cockpit?.records}
              />
            </Box>
            <Box display={activeTab === 'supervisor' ? 'flex' : 'none'} width={columns} flexDirection="column">
              <SupervisorPanel
                width={columns}
                height={Math.max(6, rows - 4)}
                theme={myTheme}
                isActive={activeTab === 'supervisor'}
                pollMs={5_000}
                cockpit={cockpit ? {
                  projection: cockpit.projection,
                  policies: cockpit.control.policies,
                  paused: cockpit.control.paused,
                  turn: cockpit.control.turn,
                  sessionAllow: cockpit.control.sessionAllow,
                  journalSeq: cockpit.records.length,
                  chainHash: cockpit.chainHash,
                  savedMeta: cockpit.savedMeta,
                  onPauseToggle: cockpit.onPauseToggle,
                  onCancel: cockpit.onCancel,
                  onNewRun: cockpit.onNewRun,
                  onTogglePolicy: cockpit.onTogglePolicy,
                  onReplay: cockpit.onReplay,
                  onExportMd: cockpit.onExportMd,
                  onExportJson: cockpit.onExportJson,
                } : undefined}
              />
            </Box>
            <Box display={activeTab === 'explorer' ? 'flex' : 'none'} width={columns} flexDirection="column">
              <ExplorerView
                files={explorerData.files}
                diffPatch={explorerData.diffPatch}
                freshness={gitBranch || 'unknown'}
                width={Math.max(40, columns - 2)}
                isActive={activeTab === 'explorer'}
                tokens={appTokens}
              />
            </Box>
          </>
        )}
      </Box>
    </ThemeProvider>
  );
};

export default App;
