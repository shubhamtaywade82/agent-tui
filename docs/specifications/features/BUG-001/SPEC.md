# BUG-001: Emit onAssistantMessage After Max-Iteration Synthesis

## Overview

When `runAgent()` in `src/agent.ts` exhausts `maxIter` tool-calling turns and enters the fallback synthesis branch, it pushes the synthesized assistant message to `messages` (and saves it to the session file) but never calls `opts.onAssistantMessage?.(...)`. As a result, `Chat.tsx` clears `streamedContent` in `finally { resetStream('idle'); }` and the final response disappears from the TUI.

## Problem

`src/agent.ts:399-411` synthesizes `synth.content`, sets `finalContent = synth.content`, and calls `messages.push({ role: 'assistant', content: synth.content })` without invoking `opts.onAssistantMessage?.(...)`. The normal non-tool-call return path at `src/agent.ts:392-394` does invoke `opts.onAssistantMessage?.(doneMsg)`.

## Scope

### In Scope

- Create a `synthMsg` (`{ role: 'assistant', content: synth.content, model: lastModel }`) in `src/agent.ts`'s max-iteration synthesis branch and call `opts.onAssistantMessage?.(synthMsg)`.
- Add an assertion-first regression test in `test/agent-synthesis-callback.test.ts` that runs `runAgent()` with a fake provider that forces tool calls past `maxIter`, then synthesizes a final response, and asserts `onAssistantMessage` is called with the synthesized content.

### Out of Scope

- Refactoring `src/agent.ts` or `src/components/Chat.tsx`.
- Fixing `handleSendMessage` metadata forwarding in `src/App.tsx` (separate ticket).
- Any changes to unrelated staged files or dependencies.

## Reuse Decisions

| Capability | Decision | Evidence |
|---|---|---|
| Existing `runAgent` assistant commit contract | reuse | `src/agent.ts:392-394` (`opts.onAssistantMessage?.(doneMsg)`) |
| Existing `runAgent` synthesis branch | extend | `src/agent.ts:399-411` |
| Regression test for synthesis callback | new | `test/agent-synthesis-callback.test.ts` |

## Acceptance Criteria

- **ACC-001:** When `runAgent()` hits `maxIter` and synthesizes a final response, `opts.onAssistantMessage` is invoked with an assistant message whose `content` equals `synth.content` and `role` equals `'assistant'`.
- **ACC-002:** Regression test fails as an assertion before the fix and passes after the fix; `npm run typecheck`, `npm test`, and `npm run build` pass.

## Risks & Rollback

- **Risk:** Callers receiving `onAssistantMessage` in synthesis could see an extra message if they also appended `result.content`.
  - **Mitigation:** `Chat.tsx` relies strictly on `onAssistantMessage` (matching `src/agent.ts:394`) and never appends `result.content` separately.
- **Rollback:** Revert the 2-line edit in `src/agent.ts` and remove the regression test.
