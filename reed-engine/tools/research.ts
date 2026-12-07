import { HumanMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { ChatOpenAI } from '@langchain/openai';
import { z } from 'zod/v4';

// Looking things up on the web, through OpenRouter's web search. Only offered when an OpenRouter
// key is configured; without it Reed researches from what the model already knows and must say
// so. Questions leave Reed's systems, so they are written as general training questions.

const SEARCH_TIMEOUT_MS = 90_000;

export function webSearchAvailable() {
  return Boolean(process.env.OPENROUTER_API_KEY);
}

export function webSearchTool(model: string, deadlineAt?: number) {
  return tool(async ({ question }, config) => {
    const timeoutMs = Math.min(SEARCH_TIMEOUT_MS, (deadlineAt ?? Infinity) - Date.now() - 5_000);
    if (timeoutMs < 10_000) return 'Search skipped: not enough time left in this turn.';
    const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(config?.signal ? [config.signal] : [])]);
    try {
      const searcher = new ChatOpenAI({
        apiKey: process.env.OPENROUTER_API_KEY,
        model,
        maxRetries: 1,
        useResponsesApi: false,
        configuration: { baseURL: 'https://openrouter.ai/api/v1', defaultHeaders: { 'X-OpenRouter-Title': 'Reed' } },
        modelKwargs: { plugins: [{ id: 'web', max_results: 6 }], reasoning: { effort: 'low', exclude: true } },
      });
      const result = await searcher.invoke([new HumanMessage(
        `Research this for a coach and answer from reliable sources (research papers, governing bodies, experienced coaches). Say where sources disagree. List the sources you used with their URLs at the end.\n\nQuestion: ${question}`,
      )], { signal });
      const text = typeof result.content === 'string'
        ? result.content
        : result.content.map(part => (typeof part === 'object' && part && 'text' in part ? String(part.text) : '')).join('');
      return text.trim().slice(0, 8_000) || 'No answer came back.';
    } catch (error) {
      return `Search failed: ${error instanceof Error ? error.message : 'unknown error'}`;
    }
  }, {
    name: 'web_search',
    description: 'Search the web and get a sourced answer. Use for things you don\'t know well: a sport\'s progressions, recent research, specific techniques. The question is sent to a search provider: ask it as a general training question, with no names, health details tied to the person, or anything else that identifies them.',
    schema: z.object({ question: z.string().min(5).max(500) }),
  });
}
