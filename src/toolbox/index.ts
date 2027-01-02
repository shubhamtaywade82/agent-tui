/**
 * Tool registry aggregator — combines the original tools (calculator,
 * skills) with the new toolbox (OpenAI media, Ollama Cloud web, code execution,
 * RAG, file ops) and the MCP servers, all behind a single ToolRegistry.
 *
 * Honors the AGENT_TOOLS / AGENT_MCP config: 'all' enables everything,
 * a list filters to named tools. MCP servers can be 'all' | 'none' | list.
 */
import { ToolRegistry } from '@nemesis-oss/ollama-sdk';
import { loadConfig, isMcpEnabled, type AgentConfig } from '../config.js';
import { log } from '../logger.js';
import { mediaTools } from './media.js';
import { webTools } from './web.js';
import { execTools } from './code.js';
import { ragTools } from './embeddings.js';
import { fileTools } from './files.js';
import { codingTools } from './coding.js';
import { subagentTools } from './subagents.js';
import { verifyTools } from './verify.js';
import { generatePlanTool } from './plan.js';
import { classifyIntentTool } from './intent.js';
import { orchestrateTool } from './orchestrate.js';
import { brainTool } from './brain.js';
import { selfImproveTools } from './self-improve.js';
import { calculator, listSkillsTool, readSkillTool, MCP_SERVERS, registerMcp, connectMcpServer, closeMcpServers } from '../tools.js';

export { closeMcpServers };

/** Safe calculator — uses the sandboxed recursive-descent parser (no eval/Function). */
export const safeCalculator = calculator;

export const CORE_TOOL_NAMES: ReadonlySet<string> = new Set([
  'read_files', 'edit_file', 'write_file', 'grep', 'glob', 'list_tree',
  'delete_path', 'run_shell', 'run_code', 'run_subagents', 'run_verification',
  'calculator', 'list_skills', 'read_skill',
]);

/** All locally-defined tools (non-MCP). */
export const allLocalTools = [
  safeCalculator,
  listSkillsTool,
  readSkillTool,
  ...mediaTools,
  ...webTools,
  ...execTools,
  ...ragTools,
  ...fileTools,
  ...codingTools,
  ...subagentTools,
  ...verifyTools,
  generatePlanTool,
  classifyIntentTool,
  orchestrateTool,
  brainTool,
  ...selfImproveTools,
];

const activeMcpClients: any[] = [];
let _registryPromise: Promise<ToolRegistry> | null = null;

function shouldInclude(name: string, cfg: AgentConfig): boolean {
  if (cfg.tools === 'all') return true;
  if (cfg.tools === 'core') return CORE_TOOL_NAMES.has(name);
  return Array.isArray(cfg.tools) && cfg.tools.includes(name);
}

/** Build (and cache) the active tool registry with local tools + MCP. */
export async function getToolRegistry(cfg?: AgentConfig): Promise<ToolRegistry> {
  const c = cfg ?? loadConfig();
  if (_registryPromise) return _registryPromise;
  _registryPromise = (async () => {
    const localTools = allLocalTools.filter((t) => shouldInclude(t.name, c));
    const registry = new ToolRegistry({
      tools: localTools,
      timeoutMs: 30_000,
      maxConcurrency: 4,
      maxOutputChars: 6000,
    });
    log.info('Local tools loaded', { count: localTools.length, names: localTools.map((t) => t.name).join(',') });

    // Skip eager MCP server spawning in core mode unless explicitly opted in.
    const skipMcp = c.tools === 'core' && process.env.AGENT_MCP_EAGER !== '1' && c.mcp === 'all';
    const mcpServers = skipMcp ? [] : MCP_SERVERS.filter((s) => s.enabled && isMcpEnabled(s.id, c));
    await Promise.allSettled(mcpServers.map(async (serverCfg) => {
      const client = await connectMcpServer(serverCfg);
      if (!client) { log.warn('MCP server failed to connect', { id: serverCfg.id }); return; }
      activeMcpClients.push(client);
      try {
        await registerMcp(registry, client, serverCfg.id);
        log.info('MCP server connected', { id: serverCfg.id, name: serverCfg.name });
      } catch (e: any) {
        log.warn('MCP register failed', { id: serverCfg.id, error: e.message });
      }
    }));
    return registry;
  })();
  return _registryPromise;
}

export async function closeToolRegistry(): Promise<void> {
  for (const c of activeMcpClients) { try { await c.close(); } catch (e) { log.warn('mcp client close failed', { error: String(e) }); } }
  activeMcpClients.length = 0;
  _registryPromise = null;
  await closeMcpServers();
}

/** List all registered tool names (local + MCP). */
export async function listToolNames(): Promise<string[]> {
  const reg = await getToolRegistry();
  return reg.definitions().map((d: any) => d.function?.name ?? d.name).filter(Boolean) as string[];
}
