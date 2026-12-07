import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// Tests run from the repository root (pnpm test).
const SCRIPT = join(process.cwd(), 'scripts', 'pull-eval-flags.ts');

function pull(input: string, out: string) {
  return execFileSync(process.execPath, ['--import', 'tsx', SCRIPT, '--input', input, '--out', out], { encoding: 'utf8' });
}

const flag = (note: string | null) => ({
  id: 'k57abcflag1',
  assistantMessageId: 'k57abcmsg1',
  note,
  flaggedAt: 1_000,
  snapshot: { surface: 'chat', userMessage: 'How did my week go?', assistantReply: 'Great week.', recentMessages: [], activeNotes: [] },
});

test('flag export becomes one eval case per flag, updated in place on the next pull', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reed-eval-flags-'));
  try {
    const input = join(dir, 'flags.json');
    const out = join(dir, 'cases');
    writeFileSync(input, JSON.stringify([flag(null), { id: 'broken' }]));
    pull(input, out);
    const [file] = readdirSync(out);
    assert.match(file, /^flag-[0-9a-f]{10}\.json$/);
    const first = JSON.parse(readFileSync(join(out, file), 'utf8'));
    assert.deepEqual(
      { id: first.id, source: first.source, surface: first.surface, note: first.note, message: first.message, baselineReply: first.baselineReply, flaggedAt: first.flaggedAt },
      { id: `flagged-${file.slice(5, 15)}`, source: 'in-app-flag', surface: 'chat', note: null, message: 'How did my week go?', baselineReply: 'Great week.', flaggedAt: 1_000 },
    );

    // A hand-added expectation survives; the new note replaces the old one; no duplicate file.
    writeFileSync(join(out, file), JSON.stringify({ ...first, expect: 'Ask about sleep.' }));
    writeFileSync(input, JSON.stringify([flag('Should have asked about sleep.')]));
    assert.match(pull(input, out), /0 added, 1 updated/);
    assert.deepEqual(readdirSync(out), [file]);
    const second = JSON.parse(readFileSync(join(out, file), 'utf8'));
    assert.equal(second.note, 'Should have asked about sleep.');
    assert.equal(second.expect, 'Ask about sleep.');
    assert.match(pull(input, out), /0 added, 0 updated, 1 unchanged/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
