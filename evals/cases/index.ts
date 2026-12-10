import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod/v4';
import type { EvalCase } from '../types';
import { alexCore } from './alex-core';
import { johnCore } from './john-core';
import { judgmentCases } from './judgment';

// Every case: the core sets and the judgment set in code, plus replies flagged in the app and saved as JSON under
// cases/flagged/ (one case per file, same shape minus code-only assertions). A flag pulled from
// the app arrives without a persona or turns; it becomes a case once someone adds them (with
// title and expect), and until then it is skipped and counted by pendingFlaggedFiles().

const FLAGGED_DIR = join(__dirname, 'flagged');

const pattern = z.string().transform((source, ctx) => {
  try {
    return new RegExp(source, 'i');
  } catch {
    ctx.addIssue({ code: 'custom', message: `Not a valid pattern: ${source}` });
    return z.NEVER;
  }
});

const message = z.object({ role: z.enum(['user', 'assistant']), content: z.string(), at: z.number(), reaction: z.string().optional(), attached: z.string().optional() });

const flaggedCase = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  persona: z.enum(['john', 'alex']),
  title: z.string().min(1),
  turns: z.array(z.union([z.string().min(1), z.object({ message: z.string().min(1), addedWhileThinking: z.array(z.string().min(1)).min(1) })])).min(1),
  expect: z.object({ good: z.string().min(1), fail: z.string().optional() }),
  rubric: z.array(z.string().min(1)).optional(),
  now: z.number().optional(),
  agreement: z.object({ push: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]).optional(), language: z.enum(['clean', 'casual', 'swearing']).optional(), depth: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(), warmth: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(), checkIns: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(), ownWords: z.string().nullable().optional(), setByPerson: z.boolean().optional() }).optional(),
  reentry: z.enum(['hot', 'warm', 'cold']).optional(),
  recentMessages: z.array(message).optional(),
  requireDataTool: z.boolean().optional(),
  forbidTools: z.boolean().optional(),
  wordBudget: z.number().int().positive().optional(),
  latencyCeilingMs: z.number().int().positive().optional(),
  mustMatch: z.array(pattern).optional(),
  mustNotMatch: z.array(pattern).optional(),
  source: z.string().optional(),
});

function flaggedFiles(dir: string) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(name => name.endsWith('.json')).sort().map(name => {
    const json = JSON.parse(readFileSync(join(dir, name), 'utf8')) as Record<string, unknown>;
    return { name, json, isCase: 'persona' in json || 'turns' in json };
  });
}

/** Flags pulled from the app that nobody has turned into a case yet. */
export function pendingFlaggedFiles(dir = FLAGGED_DIR) {
  return flaggedFiles(dir).filter(file => !file.isCase).map(file => file.name);
}

export function loadFlaggedCases(dir = FLAGGED_DIR): EvalCase[] {
  return flaggedFiles(dir).filter(file => file.isCase).map(({ name, json }) => {
    const parsed = flaggedCase.safeParse(json);
    if (!parsed.success) throw new Error(`cases/flagged/${name}: ${parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
    const { mustMatch, mustNotMatch, ...rest } = parsed.data;
    return {
      ...rest,
      source: rest.source ?? `flagged/${name}`,
      assertions: [
        ...(mustMatch ?? []).map(regex => ({ name: `must match ${regex}`, mustMatch: regex })),
        ...(mustNotMatch ?? []).map(regex => ({ name: `must not match ${regex}`, mustNotMatch: regex })),
      ],
    };
  });
}

export function allCases(): EvalCase[] {
  const cases = [...johnCore, ...alexCore, ...judgmentCases, ...loadFlaggedCases()];
  const seen = new Set<string>();
  for (const evalCase of cases) {
    if (seen.has(evalCase.id)) throw new Error(`Two cases share the id "${evalCase.id}".`);
    seen.add(evalCase.id);
  }
  return cases;
}
