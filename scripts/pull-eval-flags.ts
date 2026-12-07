/**
 * Pulls the replies the owner marked "off" in the app and writes each as an eval case.
 *
 *   pnpm evals:pull                          # dev deployment (.env.dev), newest 100 flags
 *   pnpm evals:pull --limit 300
 *   pnpm evals:pull --input flags.json       # an exportFlags result saved earlier (offline)
 *   pnpm evals:pull --out /tmp/cases         # somewhere other than evals/cases/flagged
 *
 * One file per flag, named from the flag's id, so pulling again updates the note in place and
 * never duplicates a case. Keys added to a case file by hand are kept. A flag removed in the app
 * leaves its file alone; delete the file if the case is no longer wanted.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

type ExportedFlag = {
  id: string;
  assistantMessageId: string;
  note: string | null;
  flaggedAt: number;
  snapshot: { surface: string; userMessage?: string; assistantReply: string } & Record<string, unknown>;
};

const { values } = parseArgs({
  options: {
    input: { type: 'string' },
    out: { type: 'string', default: 'evals/cases/flagged' },
    limit: { type: 'string', default: '100' },
    'env-file': { type: 'string', default: '.env.dev' },
  },
});

function loadFlags(): unknown {
  if (values.input) return JSON.parse(readFileSync(resolve(values.input), 'utf8'));
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`--limit must be a positive whole number, got ${values.limit}`);
  const output = execFileSync('pnpm', ['exec', 'convex', 'run', '--env-file', values['env-file'], 'reedEvalFlags:exportFlags', JSON.stringify({ limit })], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 256 * 1024 * 1024,
  });
  // `convex run` prints the return value; anything before it is CLI chatter.
  const start = output.indexOf('[');
  if (start < 0) throw new Error(`exportFlags returned no list:\n${output.slice(0, 500)}`);
  return JSON.parse(output.slice(start));
}

function isFlag(value: unknown): value is ExportedFlag {
  if (!value || typeof value !== 'object') return false;
  const flag = value as Partial<ExportedFlag>;
  return typeof flag.id === 'string'
    && typeof flag.flaggedAt === 'number'
    && (flag.note === null || typeof flag.note === 'string')
    && Boolean(flag.snapshot) && typeof flag.snapshot?.assistantReply === 'string' && typeof flag.snapshot?.surface === 'string';
}

/** Stable across pulls: the same flag always lands in the same file. */
function shortId(flagId: string) {
  return createHash('sha256').update(flagId).digest('hex').slice(0, 10);
}

function toCase(flag: ExportedFlag) {
  const id = shortId(flag.id);
  return {
    file: `flag-${id}.json`,
    body: {
      id: `flagged-${id}`,
      source: 'in-app-flag',
      flagId: flag.id,
      flaggedAt: flag.flaggedAt,
      surface: flag.snapshot.surface,
      note: flag.note,
      message: flag.snapshot.userMessage ?? null,
      baselineReply: flag.snapshot.assistantReply,
      snapshot: flag.snapshot,
    },
  };
}

function main() {
  const raw = loadFlags();
  if (!Array.isArray(raw)) throw new Error('Expected a list of flags.');
  const flags = raw.filter(isFlag);
  if (flags.length !== raw.length) console.warn(`Skipped ${raw.length - flags.length} malformed flag(s).`);

  const outDir = resolve(values.out);
  mkdirSync(outDir, { recursive: true });
  const counts = { added: 0, updated: 0, unchanged: 0 };
  for (const flag of flags) {
    const { file, body } = toCase(flag);
    const path = join(outDir, file);
    const before = existsSync(path) ? readFileSync(path, 'utf8') : null;
    const kept = before ? JSON.parse(before) as Record<string, unknown> : {};
    const next = `${JSON.stringify({ ...kept, ...body }, null, 2)}\n`;
    if (before === next) {
      counts.unchanged += 1;
      continue;
    }
    writeFileSync(path, next);
    counts[before === null ? 'added' : 'updated'] += 1;
  }
  console.log(`${flags.length} flag(s) → ${outDir}: ${counts.added} added, ${counts.updated} updated, ${counts.unchanged} unchanged.`);
}

main();
