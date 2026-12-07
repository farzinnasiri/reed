# Reed engine: harness research

Date: 2026-10-12. Purpose: choose what the new Reed engine is built on, so we don't build our own harness. Roots: [SOUL.md](../../SOUL.md).

## What the engine has to do

- A real loop: think, call tools, read results, decide whether it needs more, and keep going until it has an answer. No fixed cap of three calls.
- Delegate: start a research or analysis job in the background ("let me look through your last year") and come back with the result later.
- Analyse long histories: pull a year of logs into focus with tools, and do the arithmetic in code, not in the model.
- Load skills on demand: coaching procedures distilled from books, videos and experience, general and specialist.
- Keep memory: facts, observations with evidence, conversation episodes, and an evolving mental model of the user.
- Use several models: one with the best personality to speak, stronger ones to reason, others for images.
- Produce structured answers (generative UI) as well as text.
- Run without the app UI, so it can be tested by scripts and simulated users, and later exposed through MCP to ChatGPT, Claude and others.
- Live on our stack: Convex is the source of truth, TypeScript throughout.

## Where we are

Today's Reed is a pipeline, not a harness. About eight single-purpose model calls each prepare part of a context packet (context agent, coach state, summary, image analysis, coaching memory, outreach, profile insight), and one model writes the reply. The context agent is capped at 3 iterations and 4 tool calls (`convex/reedContextGraph.ts`). It already uses LangChain and LangGraph, with Langfuse tracing.

Worth keeping: the data layer, the coaching memory, the mental model and its reconciler, multi-model support, and tracing.

## Hard constraints from Convex

From the [Convex limits page](https://docs.convex.dev/production/state/limits):

- Node actions run for at most **10 minutes** with 512 MiB RAM. Convex-runtime actions run for 30 minutes but have only 64 MiB and no Node libraries, and LangChain needs Node.
- So any agent run that might go longer than 10 minutes has to be split into steps. The [Workflow component](https://www.convex.dev/components/workflow) does that durably: steps survive restarts, retry, can sleep or wait for events, and their status is reactive. That's our background-job layer whichever harness we pick.

## Options

### A. LangChain Deep Agents (TypeScript) inside Convex. Recommended

[deepagents](https://reference.langchain.com/javascript/deepagents) is LangChain's harness on top of LangGraph. It ships the parts we'd otherwise build: planning, a task tool that spawns subagents (including async subagents), **skills in the Agent Skills `SKILL.md` format**, memory middleware, summarization for long contexts, and pluggable storage "backends" behind a `BackendProtocol`.

- **For:** it covers almost every requirement directly. It uses the LangChain model layer we already have, so Kimi, GPT and Gemini all work. It sits on the LangGraph we already run, and Langfuse already traces it.
- **Against:** it's large and moves fast; sources disagree on the current version, so pin it. It assumes a filesystem; we'd write a Convex-backed backend so memory, skills and scratch files live in Convex. A run can't exceed 10 minutes, so long jobs must be workflow steps. Bending its internals too far would mean fighting the framework.

### B. Convex Agent component + AI SDK + Workflow

[Convex Agent](https://docs.convex.dev/agents) is native to our backend: threads, persisted messages that update live, streaming, vector and text search over history, usage tracking, rate limits, and [durable workflows](https://docs.convex.dev/agents/workflows).

- **For:** the best fit with Convex. It's the fallback if A fights Convex.
- **Against:** no skills, no planning, no subagents. We'd build the harness ourselves, which is what we want to avoid. It would also move us from LangChain to the AI SDK.

### C. Pi (`pi-agent-core`)

[Pi](https://pyshine.com/Pi-Mono-Full-Stack-AI-Agent-Toolkit/) is a small, well-liked agent loop with a multi-provider model layer.

- **Against:** it deliberately leaves out subagents, MCP, planning and background work, and expects those to come from extensions. It's built around local coding agents and has no permission model. Its ownership also changed hands in April 2026. The loop is elegant, but we'd build everything around it.

### D. Mastra

A full TypeScript agent runtime: workflows, memory, RAG, evals. Version 1.0 shipped in January 2026 ([comparison](https://www.alexcloudstar.com/blog/ai-agent-frameworks-comparison-2026)).

- **Against:** it wants its own storage and server, which competes with Convex as the source of truth. We'd end up with two backends.

### E. Vendor SDKs (OpenAI Agents SDK, Claude Agent SDK)

- **OpenAI Agents SDK:** good, but tilted toward OpenAI models. We want Kimi to speak.
- **Claude Agent SDK:** drives a Claude Code process with a filesystem and subprocesses, which doesn't fit inside Convex actions. Both lock in a vendor.

## Recommendation

1. **The engine is a TypeScript package, not a Convex feature.** It holds the character, skills, tools, memory model and the loop. It talks to the world through a few ports: storage, models, clock and outbound messages. Convex hosts it, the app is one client, test scripts and simulated users are another, and an MCP server is a later third client. This is what makes "test Reed without a UI" and "ChatGPT asks Reed" possible.
2. **The loop is Deep Agents (A)**, with a Convex-backed storage backend. Background and long jobs run as Convex Workflow steps.
3. **Skills use the [Agent Skills](https://agentskills.io/) format** (`SKILL.md` folders). It's an open standard adopted across 30+ agent tools, and Deep Agents loads it natively. Agents see a skill's short description and load the full procedure only when needed. Your curation of books and videos produces skills in this format.
4. **Generative UI starts with a fixed catalog.** Reed can only emit components we've defined (yes or no, options, a slider, a plan card, a chart), each with a typed schema. The best fit I found is [json-render](https://cdn.jsdelivr.net/gh/vercel-labs/json-render@main/README.md) (Apache-2.0, Zod catalogs, an official React Native renderer). [A2UI](https://a2ui.org/introduction/agent-ui-ecosystem/) is Google's standard for the same idea, but its React Native renderer is a small community project ([renderers](https://a2ui.org/ecosystem/renderers/)). [MCP Apps](https://sunpeak.ai/blogs/mcp-apps-vs-a2ui/) is the path for connectors later. For context, ChatGPT's Intelligent UI shipped on [October 7](https://propakistani.pk/2026/10/08/openai-is-turning-chatgpt-into-a-more-interactive-interface/); "answers as interfaces" is becoming the norm.
5. **Don't commit yet. Run a short spike first** that proves, end to end:
   - Deep Agents runs inside a Convex Node action, with Kimi speaking and a GPT model reasoning.
   - A Convex-backed storage backend works for memory and skills.
   - An async subagent survives across Workflow steps beyond the 10-minute action limit.
   - A skill loads from the repo and changes behaviour.
   - Langfuse traces the whole run.
   - A script can drive a conversation with no app.

   If the spike shows Deep Agents fighting Convex, fall back to B and write our own small skills loader, which is mostly reading markdown.

## Open questions

- Does Deep Agents' async subagent model map cleanly onto Convex Workflow steps, or do we drive delegation ourselves?
- What's the right split between "computed in code" readings (load, consistency, recency) and model judgment? This belongs to the engine design, not the harness.
- How streaming of structured UI reaches the React Native client through Convex (reactive queries over streamed message parts is the likely answer).

## Sources

- [Convex limits](https://docs.convex.dev/production/state/limits), [Convex Agents](https://docs.convex.dev/agents), [Agents + Workflows](https://docs.convex.dev/agents/workflows), [Workflow component](https://www.convex.dev/components/workflow)
- [deepagents JS reference](https://reference.langchain.com/javascript/deepagents), [deepagents subagents](https://reference.langchain.com/javascript/deepagents/subagents)
- [Agent Skills](https://agentskills.io/), [SKILL.md adoption](https://noqta.tn/en/news/skill-md-open-standard-30-ai-coding-tools-adoption-2026)
- [Pi overview](https://pyshine.com/Pi-Mono-Full-Stack-AI-Agent-Toolkit/), [Pi harness](https://www.implicator.ai/pi-is-not-a-claude-code-rival-it-is-a-harness-rebellion/)
- [TS agent frameworks 2026](https://www.alexcloudstar.com/blog/ai-agent-frameworks-comparison-2026), [Mastra vs AI SDK](https://www.cipherprojects.com/blog/posts/mastra-vs-vercel-ai-sdk-2026/)
- [A2UI ecosystem](https://a2ui.org/introduction/agent-ui-ecosystem/), [A2UI renderers](https://a2ui.org/ecosystem/renderers/), [AG-UI generative UI](https://docs.ag-ui.com/concepts/generative-ui-specs), [MCP Apps vs A2UI](https://sunpeak.ai/blogs/mcp-apps-vs-a2ui/), [json-render](https://cdn.jsdelivr.net/gh/vercel-labs/json-render@main/README.md), [json-render on InfoQ](https://infoq.com/news/2026/03/vercel-json-render)
- [ChatGPT Intelligent UI](https://propakistani.pk/2026/10/08/openai-is-turning-chatgpt-into-a-more-interactive-interface/)
