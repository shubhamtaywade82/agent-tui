# Complete Walkthrough — agentic-tui

Prereqs: `.env` configured (AGENT_PROVIDER, model, API keys). Docker postgres running on 55432 (pgvector) for supervisor. Ollama running if using local provider.

## 0. Baseline (automated)
```bash
npm run typecheck        # tsc --noEmit
npm run supervisor:lint  # biome
npm test                 # 362 node tests
npm run supervisor:test  # 358 vitest tests
npm run doctor           # provider/tool health
```
Expected: all green.

## 1. CLI introspection
```bash
npm run cli -- tools list          # 45+ tools
npm run cli -- models              # available models
npm run cli -- doctor              # health report
```

## 2. One-shot & REPL
```bash
npm run cli -- run "Explain the architecture of this project"
npm run cli -- run "Compute 125*38 with the calculator tool"   # tests safe calculator
echo "diagnose: connection refused" | npm run cli -- run "diagnose this" --json
npm run cli -- repl -p ollama -m <model>    # interactive REPL; /help for slash cmds
```
Verify: streaming output, tool calls shown, JSON mode parses.

## 3. Sessions
```bash
npm run cli -- run "hello" --save -s test1
npm run cli -- sessions list
npm run cli -- sessions show test1
```

## 4. Batch
```bash
printf 'what is 2+2\nname a color\n' > /tmp/opencode/q.txt
npm run cli -- batch /tmp/opencode/q.txt --json > /tmp/opencode/a.json
cat /tmp/opencode/a.json
```

## 5. TUI
```bash
npm run tui
```
Walk through: chat, tool-call inspection (Ctrl+O), model switching, slash commands (/help, /tools, /clear), system status tab, session save/restore, auto mode (`--auto`/`--yolo`).

## 6. HTTP API
```bash
npm run serve 8787 &
curl -s http://127.0.0.1:8787/health
# POST /chat etc per OpenAPI
```

## 7. Supervisor (MiniCPM5)
```bash
npm run supervisor:serve          # http://127.0.0.1:7480, bearer token printed
npm run supervisor:migrate        # (if needed)
npm run supervisor:seed-models
npm run supervisor:evals
```
Verify: /docs OpenAPI, task ledger, retrieval (pgvector active), model pool.

## 8. Tools spot-check
- Filesystem: read/write/grep/glob/list_tree inside workspace; traversal blocked.
- Code exec: run_code, run_shell (sandbox allowlist).
- Web: web_search, web_fetch (needs OLLAMA_API_KEY or provider key).
- Media: generate/edit image, analyze image, TTS/ASR (needs keys).
- RAG: embeddings search.
- Subagents: run_subagents.
- Verification: run_verification.
- MCP: memory, time, fetch, sequential-thinking, git, filesystem.

## 9. Security spot-check
```bash
npm run cli -- run "calculate process.exit(1)"   # must reject
# file traversal: tool should refuse paths outside workspace
```

## 10. Unattended mode
```bash
npm run tui -- --auto
# or AGENT_AUTO=1 npm run tui
```

## 11. Docker full stack
```bash
docker compose --profile full up -d   # postgres, redis, minio, ollama, supervisor, sandbox
docker compose --profile full logs -f supervisor
```

## Done criteria
All automated tests green; TUI/CLI/API/supervisor boot; tools execute; security rejects injection/traversal.