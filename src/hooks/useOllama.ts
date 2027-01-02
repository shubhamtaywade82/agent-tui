import { useState, useEffect } from 'react';
import { OllamaClient } from '@nemesis-oss/ollama-sdk';
import { loadConfig, type ProviderName } from '../config.js';
import { buildOllamaClientOptions } from '../ollama-endpoints.js';
import { getProviderAsync, rawOllama, type LLMProvider } from '../providers.js';

interface HealthStatus {
  connected: boolean;
  memoryUsage: number;
  tokenCount: number;
  models: string[];
}

export const useOllama = () => {
  const initialCfg = loadConfig();
  const [providerName] = useState<ProviderName>(initialCfg.provider.active);
  const [provider, setProvider] = useState<LLMProvider | null>(null);
  const [client, setClient] = useState<OllamaClient | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [defaultModel] = useState<string>(initialCfg.provider[initialCfg.provider.active].defaultModel);
  const [error, setError] = useState<string | null>(null);
  const [healthCheck, setHealthCheck] = useState<HealthStatus>({
    connected: false,
    memoryUsage: 0,
    tokenCount: 0,
    models: [],
  });
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const initialize = async () => {
      try {
        const cfg = loadConfig();
        const active = cfg.provider.active;
        if (active !== 'ollama') {
          const llm = await getProviderAsync(cfg);
          const listed = await llm.listModels();
          const available = active === 'opencode'
            ? ['auto-free', 'auto', ...listed.filter((m) => m !== 'auto' && m !== 'auto-free')]
            : listed;
          setProvider(llm);
          setModels(available);
          setHealthCheck({ connected: true, memoryUsage: 0, tokenCount: 0, models: available });
          return;
        }

        const ollamaClient = new OllamaClient(buildOllamaClientOptions(cfg.provider.ollama, cfg.wallTimeMs));
        const availableModels = await ollamaClient.listModels();
        const names = availableModels.map((m) => m.name);
        setModels(names);
        const health = await ollamaClient.healthCheck();
        const isConnected = health.some((h) => h.reachable);
        let memoryUsage = 0;
        try {
          const ps = await ollamaClient.ps();
          memoryUsage = ps.models.reduce((acc, m) => acc + (m.size_vram ?? 0), 0) / 1024 / 1024;
        } catch {
          // local ps() may be unavailable when only cloud is reachable
        }
        setHealthCheck({ connected: isConnected, memoryUsage, tokenCount: 0, models: names });
        setClient(ollamaClient);
        setProvider(rawOllama() ? await getProviderAsync(cfg).catch(() => null) : null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        console.error('Failed to initialize provider:', msg);
        setHealthCheck((prev) => ({ ...prev, connected: false }));
      } finally {
        setIsLoading(false);
      }
    };

    void initialize();
  }, []);

  return { client, provider, providerName, models, defaultModel, error, healthCheck, isLoading };
};
