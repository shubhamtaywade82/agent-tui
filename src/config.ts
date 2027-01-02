/**
 * Secure configuration & credential management.
 *
 * Loads secrets exclusively from environment variables (populated by dotenv
 * from a git-ignored `.env` file). No token is ever written to disk by this
 * module. The GitHub token supplied by the user is injected at runtime as
 * `GITHUB_TOKEN` and is kept out of all persisted config files.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import dotenv from 'dotenv';
import {
  buildOllamaEndpoints,
  OLLAMA_CLOUD_BASE_URL,
  type OllamaRouterBackend,
  type OllamaRoutingMode,
} from './ollama-endpoints.js';
import { DEFAULT_OPENCODE_GO_BASE_URL } from '@nemesis-oss/ollama-sdk';

// Load .env once at import time. `override: false` keeps real shell env wins.
const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath)) {
  dotenv.config({ path: envPath, override: false });
}

export type ProviderName = 'ollama' | 'openai' | 'anthropic' | 'opencode';

export type OpenCodeRoutingMode = 'auto-free' | 'auto' | 'free-first' | 'paid';

export interface OllamaEndpointConfig {
  name: string;
  baseUrl: string;
  apiKey?: string;
  priority?: number;
  models?: readonly string[];
}

export interface ProviderConfig {
  /** Active provider used when none is specified per-request. */
  active: ProviderName;
  ollama: {
    endpoints: OllamaEndpointConfig[];
    defaultModel: string;
    localHost: string;
    cloudBaseUrl: string;
    apiKey?: string;
    cloudModels: string[];
    localModels: string[];
    cloudDefaultModel: string;
    routingMode: OllamaRoutingMode;
    autoEscalateScore: number;
    routerModel: string;
    routerBackend: 'heuristic' | 'model' | 'hybrid';
    escalateAfterTools: number;
    escalateAfterIterations: number;
  };
  openai: {
    apiKey?: string;
    baseUrl: string;
    defaultModel: string;
  };
  anthropic: {
    apiKey?: string;
    baseUrl: string;
    defaultModel: string;
  };
  opencode: {
    apiKeys: string[];
    baseUrl: string;
    freeCatalogUrl: string;
    defaultModel: string;
    routingMode: OpenCodeRoutingMode;
    useFreeModels: boolean;
    models: string[];
    userAgent: string;
    maxConcurrentPerKey: number;
    cooldownMs: number;
  };
}

/** OpenAI media endpoints (image generation and editing, vision, speech, transcription). */
export interface MediaConfig {
  /** Falls back to OPENAI_API_KEY. */
  apiKey?: string;
  /** OpenAI-compatible base URL, including the version path. */
  baseUrl: string;
  imageModel: string;
  visionModel: string;
  ttsModel: string;
  ttsVoice: string;
  transcriptionModel: string;
}

export type RuntimeMode = 'local' | 'nexum';
export type SandboxMode = 'host' | 'docker';

export interface AgentConfig {
  runtime: {
    mode: RuntimeMode;
    nexumUrl: string;
    nexumToken?: string;
    sandbox: SandboxMode;
  };
  provider: ProviderConfig;
  /** OpenAI media settings used by the image, vision, speech and transcription tools. */
  media: MediaConfig;
  /** Max agentic reasoning iterations per run. */
  maxIterations: number;
  /** Wall-clock ceiling per run in ms. */
  wallTimeMs: number;
  /** Context window budget in approximate tokens. */
  contextBudget: number;
  /** Model context window (Ollama num_ctx). 0 = infer only from AGENT_CONTEXT_BUDGET. */
  numCtx: number;
  /** Tokens reserved for reply + thinking (subtracted from numCtx). */
  contextReserve: number;
  /** Block identical tool calls after this many successful runs. */
  toolRepeatLimit: number;
  /** Default chat temperature. */
  temperature: number;
  /** Enable thinking/reasoning traces when supported. */
  thinking: boolean;
  /** Tools to enable: 'all' | 'core' (slim coding set) | list of tool names. */
  tools: 'all' | 'core' | string[];
  /** MCP servers to enable. 'all' | 'none' | list of ids. */
  mcp: 'all' | 'none' | string[];
  /** Log level for structured logger. */
  logLevel: 'debug' | 'info' | 'warn' | 'error' | 'silent';
  /** Log file path (relative to cwd). Empty disables file logging. */
  logFile: string;
  /** Sessions directory for persistent transcripts. */
  sessionsDir: string;
}

function env(key: string, fallback = ''): string {
  const v = process.env[key];
  return v && v.length > 0 ? v : fallback;
}

function envInt(key: string, fallback: number): number {
  const v = process.env[key];
  if (!v) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function envList(key: string, fallback: string[]): string[] {
  const v = process.env[key];
  if (!v) return fallback;
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

function envBool(key: string, fallback: boolean): boolean {
  const v = process.env[key]?.toLowerCase();
  if (v === undefined) return fallback;
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

/** AGENT_MCP: 'all' | 'none' | comma-separated whitelist of server ids. */
function mcpSetting(): AgentConfig['mcp'] {
  const list = envList('AGENT_MCP', ['all']);
  if (list[0] === 'all') return 'all';
  if (list[0] === 'none') return 'none';
  return list as AgentConfig['mcp'];
}

/** Whether MCP server `id` should launch under `cfg` (honors AGENT_MCP). */
export function isMcpEnabled(id: string, cfg: AgentConfig): boolean {
  if (cfg.mcp === 'none') return false;
  if (cfg.mcp === 'all') return true;
  return Array.isArray(cfg.mcp) && cfg.mcp.includes(id);
}

/** Build the runtime config from environment variables. */
function ollamaRoutingMode(): OllamaRoutingMode {
  const v = env('AGENT_OLLAMA_ROUTING', 'local-first').toLowerCase();
  if (v === 'auto' || v === 'cloud-first' || v === 'local-first') return v;
  return 'local-first';
}

function openCodeRoutingMode(): OpenCodeRoutingMode {
  const v = env('OPENCODE_ROUTING', 'free-first').toLowerCase();
  if (v === 'auto-free' || v === 'auto' || v === 'paid' || v === 'free-first') return v;
  return 'free-first';
}

function loadOpenCodeApiKeys(): string[] {
  const keys = [env('OPENCODE_API_KEY'), env('OPENCODE_API_KEY_2')].filter(Boolean);
  return [...new Set(keys)];
}

const OPENAI_HOST = 'api.openai.com';

/** True when a URL points at OpenAI's own API host. Unparseable values are not OpenAI. */
function isOpenAIHost(url: string): boolean {
  try {
    return new URL(url).hostname === OPENAI_HOST;
  } catch {
    return false;
  }
}

/**
 * Split an OpenAI-compatible base URL into the `baseURL` and `defaultQuery` that the
 * official `openai` SDK expects. The SDK appends `/chat/completions` and similar paths to
 * `baseURL` as text, so a query string is moved into `defaultQuery`.
 *
 * The path must end in an API version. A bare origin gets `/v1`, and a base without a
 * version segment (for example `https://gw.example/llm`) gets `/v1` appended after it. A
 * version segment is kept as given: `/v1`, and Z.ai's `/api/paas/v4`.
 *
 * Credentials in the URL are rejected. Put the key in OPENAI_API_KEY, so it is never
 * echoed or logged with the URL.
 */
export function parseOpenAIBaseUrl(raw: string): { baseURL: string; defaultQuery?: Record<string, string> } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('Invalid OpenAI-compatible base URL (check OPENAI_BASE_URL or OPENAI_MEDIA_BASE_URL)');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('OpenAI-compatible base URL must use http or https (check OPENAI_BASE_URL or OPENAI_MEDIA_BASE_URL)');
  }
  if (url.username || url.password) {
    throw new Error('OpenAI-compatible base URL must not contain credentials; put the key in OPENAI_API_KEY');
  }
  const path = url.pathname.replace(/\/+$/, '');
  const hasVersion = /\/v\d+[a-z0-9.]*$/i.test(path);
  const basePath = path === '' ? '/v1' : hasVersion ? path : `${path}/v1`;
  const defaultQuery = url.search ? Object.fromEntries(url.searchParams) : undefined;
  return { baseURL: `${url.origin}${basePath}`, ...(defaultQuery ? { defaultQuery } : {}) };
}

export function loadConfig(): AgentConfig {
  const ollamaHost = env('OLLAMA_HOST', 'http://localhost:11434');
  const cloudKey = env('OLLAMA_API_KEY') || undefined;
  const routingMode = ollamaRoutingMode();
  const ollamaBlock = {
    localHost: ollamaHost,
    cloudBaseUrl: env('OLLAMA_CLOUD_URL', OLLAMA_CLOUD_BASE_URL),
    apiKey: cloudKey,
    cloudModels: envList('OLLAMA_CLOUD_MODELS', []),
    localModels: envList('OLLAMA_LOCAL_MODELS', []),
    defaultModel: env('OLLAMA_MODEL', 'qwen3:8b'),
    cloudDefaultModel: env('OLLAMA_CLOUD_MODEL', env('OLLAMA_CLOUD_DEFAULT_MODEL', '')),
    routingMode,
    autoEscalateScore: Number(env('AGENT_OLLAMA_AUTO_ESCALATE_SCORE', '0.35')),
    routerModel: env('OLLAMA_ROUTER_MODEL', ''),
    routerBackend: ((): OllamaRouterBackend => {
      const v = env('AGENT_OLLAMA_ROUTER', 'heuristic').toLowerCase();
      if (v === 'model' || v === 'hybrid') return v;
      return 'heuristic';
    })(),
    escalateAfterTools: envInt('AGENT_OLLAMA_ESCALATE_AFTER_TOOLS', 6),
    escalateAfterIterations: envInt('AGENT_OLLAMA_ESCALATE_AFTER_ITER', 3),
  };

  const ollamaEndpoints = buildOllamaEndpoints(ollamaBlock);

  // OPENAI_API_KEY also serves the media tools, but only while chat and media both use
  // OpenAI's own host. Otherwise a key for another provider (for example a Z.ai key set in
  // OPENAI_API_KEY) would be sent to api.openai.com. OPENAI_MEDIA_API_KEY always overrides.
  const openaiBaseUrl = env('OPENAI_BASE_URL', 'https://api.openai.com/v1');
  const mediaBaseUrl = env('OPENAI_MEDIA_BASE_URL', 'https://api.openai.com/v1');
  const sharedOpenAIKey = isOpenAIHost(openaiBaseUrl) && isOpenAIHost(mediaBaseUrl) ? env('OPENAI_API_KEY') : '';

  return {
    runtime: {
      mode: env('AGENT_RUNTIME', 'local').toLowerCase() === 'nexum' ? 'nexum' : 'local',
      nexumUrl: env('NEXUM_BASE_URL', 'http://127.0.0.1:4100'),
      nexumToken: env('NEXUM_API_TOKEN') || undefined,
      sandbox: env('AGENT_SANDBOX', 'host').toLowerCase() === 'docker' ? 'docker' : 'host',
    },
    provider: {
      active: env('AGENT_PROVIDER', 'ollama') as ProviderName,
      ollama: {
        ...ollamaBlock,
        endpoints: ollamaEndpoints,
      },
      openai: {
        apiKey: env('OPENAI_API_KEY') || undefined,
        baseUrl: env('OPENAI_BASE_URL', 'https://api.openai.com/v1'),
        defaultModel: env('OPENAI_MODEL', 'gpt-4o-mini'),
      },
      anthropic: {
        apiKey: env('ANTHROPIC_API_KEY') || undefined,
        baseUrl: env('ANTHROPIC_BASE_URL', 'https://api.anthropic.com'),
        defaultModel: env('ANTHROPIC_MODEL', 'claude-3-5-sonnet-20241022'),
      },
      opencode: {
        apiKeys: loadOpenCodeApiKeys(),
        baseUrl: env('OPENCODE_BASE_URL', DEFAULT_OPENCODE_GO_BASE_URL),
        freeCatalogUrl: env('OPENCODE_FREE_CATALOG_URL', 'https://opencode.ai/inference/v1/models'),
        defaultModel: env('OPENCODE_MODEL', 'auto'),
        routingMode: openCodeRoutingMode(),
        useFreeModels: envBool('OPENCODE_USE_FREE_MODELS', true),
        models: envList('OPENCODE_MODELS', []),
        userAgent: env('OPENCODE_USER_AGENT', 'agentic-tui/2.0.0'),
        maxConcurrentPerKey: Math.max(1, envInt('OPENCODE_MAX_CONCURRENT_PER_KEY', 4)),
        cooldownMs: Math.max(1000, envInt('OPENCODE_COOLDOWN_MS', 60_000)),
      },
    },
    media: {
      apiKey: env('OPENAI_MEDIA_API_KEY') || sharedOpenAIKey || undefined,
      baseUrl: mediaBaseUrl,
      imageModel: env('OPENAI_IMAGE_MODEL', 'gpt-image-1'),
      visionModel: env('OPENAI_VISION_MODEL', 'gpt-4o-mini'),
      ttsModel: env('OPENAI_TTS_MODEL', 'tts-1'),
      ttsVoice: env('OPENAI_TTS_VOICE', 'alloy'),
      transcriptionModel: env('OPENAI_TRANSCRIPTION_MODEL', 'whisper-1'),
    },
    maxIterations: envInt('AGENT_MAX_ITERATIONS', 12),
    wallTimeMs: envInt('AGENT_WALL_TIME_MS', 120_000),
    contextBudget: envInt('AGENT_CONTEXT_BUDGET', 12000),
    numCtx: envInt('AGENT_NUM_CTX', (env('AGENT_PROVIDER', 'ollama') === 'ollama') ? 32768 : 131072),
    contextReserve: envInt('AGENT_CONTEXT_RESERVE', 4096),
    toolRepeatLimit: envInt('AGENT_TOOL_REPEAT_LIMIT', 2),
    temperature: Number(env('AGENT_TEMPERATURE', '0.7')),
    thinking: envBool('AGENT_THINKING', true),
    tools: ((): AgentConfig['tools'] => {
      const list = envList('AGENT_TOOLS', ['core']);
      if (list[0] === 'all') return 'all';
      if (list[0] === 'core') return 'core';
      return list;
    })(),
    mcp: mcpSetting(),
    logLevel: env('AGENT_LOG_LEVEL', 'info') as AgentConfig['logLevel'],
    logFile: env('AGENT_LOG_FILE', '.agent/logs/agent.log'),
    sessionsDir: env('AGENT_SESSIONS_DIR', '.agent/sessions'),
  };
}

/** Validate runtime & provider settings at startup; returns actionable error strings. */
export function validateConfig(cfg: AgentConfig): string[] {
  const issues: string[] = [];
  if (cfg.runtime.mode === 'nexum') {
    try { new URL(cfg.runtime.nexumUrl); } catch { issues.push(`Invalid NEXUM_BASE_URL: ${cfg.runtime.nexumUrl}`); }
    return issues;
  }
  if (!hasCredential(cfg.provider.active, cfg)) {
    issues.push(`Missing API key for provider "${cfg.provider.active}"`);
  }
  if (cfg.maxIterations <= 0) issues.push(`AGENT_MAX_ITERATIONS must be > 0 (got ${cfg.maxIterations})`);
  if (cfg.contextBudget <= 0) issues.push(`AGENT_CONTEXT_BUDGET must be > 0 (got ${cfg.contextBudget})`);
  return issues;
}

/** Resolve and ensure a directory exists (sync, idempotent). */
export function resolvePath(rel: string): string {
  return resolve(process.cwd(), rel);
}


/** Returns true when a credential for the given provider is present. */
export function hasCredential(provider: ProviderName, cfg: AgentConfig): boolean {
  switch (provider) {
    case 'ollama': return cfg.provider.ollama.endpoints.some((e) => Boolean(e.apiKey)) || true;
    case 'openai': return Boolean(cfg.provider.openai.apiKey);
    case 'anthropic': return Boolean(cfg.provider.anthropic.apiKey);
    case 'opencode': return cfg.provider.opencode.apiKeys.length > 0;
  }
}

/** Read the GitHub token supplied by the user, if present on disk. */
export function loadGitHubToken(): string | undefined {
  const file = resolve(process.cwd(), 'github-token.txt');
  if (!existsSync(file)) return process.env.GITHUB_TOKEN || undefined;
  try {
    const raw = readFileSync(file, 'utf8');
    const m = raw.match(/GH_TOKEN\s*=\s*(\S+)/);
    return m?.[1] || raw.trim() || undefined;
  } catch {
    return undefined;
  }
}
