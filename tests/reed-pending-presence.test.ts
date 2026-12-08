import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { platformModule } from './helpers/platform-module';
import type { ReplyStage } from '../domains/reed/reply-flow';

test('the pending line names the stage the server reports, pauses when hidden, and stops on completion', async (t) => {
  const dom = new JSDOM('<div id="root"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const { usePendingPresence, REED_RECOVERY_LINES } = platformModule<
    typeof import('../components/reed/presence/use-pending-presence')
  >('components/reed/presence/use-pending-presence.ts', {
    '@/design/motion': { reedMotion: { presence: { hintDelayMs: 400, recoveryStepMs: 4800 } } },
  });
  let input: { active: boolean; pending: boolean; stage: ReplyStage; activity?: string | null; recovering: boolean; transcribing: boolean } = { active: true, pending: true, stage: 'received', recovering: false, transcribing: false };
  let output!: ReturnType<typeof usePendingPresence>;
  function Waiting() { output = usePendingPresence(input); return null; }
  const root = createRoot(document.getElementById('root')!);
  const render = async () => act(async () => root.render(createElement(Waiting)));
  const advance = async (ms: number) => act(async () => t.mock.timers.tick(ms));
  await render();
  assert.equal(output.hint, null, 'a quick reply never flashes a line');
  assert.equal(output.expression, 'thinking');
  await advance(400);
  assert.equal(output.hint, 'Reading');

  input = { ...input, stage: 'reading' };
  await render();
  assert.equal(output.hint, 'Thinking');
  await advance(20_000);
  assert.equal(output.hint, 'Thinking', 'a stage line never rotates or counts time');

  input = { ...input, stage: 'looking', activity: 'Looking at your squat' };
  await render();
  assert.equal(output.hint, 'Looking at your squat', 'the label is the running tool, as the server wrote it');
  assert.equal(output.expression, 'focused');
  input = { ...input, activity: null };
  await render();
  assert.equal(output.hint, 'Looking into it');

  input = { ...input, stage: 'writing' };
  await render();
  assert.equal(output.hint, 'Writing');
  assert.equal(output.expression, 'typing');

  input = { ...input, active: false };
  await render();
  assert.equal(output.hint, null, 'hidden surfaces show nothing');

  input = { ...input, active: true, recovering: true };
  await render();
  assert.ok(REED_RECOVERY_LINES.includes(output.hint as typeof REED_RECOVERY_LINES[number]), 'a reported failure shows recovery copy immediately');
  assert.equal(output.expression, 'thinking');
  const recoveryFirst = output.hint;
  await advance(4800);
  assert.notEqual(output.hint, recoveryFirst, 'recovery copy rotates');

  input = { ...input, pending: false, recovering: false };
  await render();
  assert.equal(output.hint, null, 'completion clears the line at once');

  input = { ...input, pending: true, stage: 'received' };
  await render();
  await advance(400);
  assert.equal(output.hint, 'Reading', 'the next reply starts over');

  input = { ...input, pending: false, transcribing: true };
  await render();
  await advance(400);
  assert.equal(output.hint, 'Transcribing');
  assert.equal(output.expression, 'thinking');
  await act(async () => root.unmount());
});
