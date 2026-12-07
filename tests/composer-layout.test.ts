import assert from 'node:assert/strict';
import test from 'node:test';
import { composerKeyboardLift, composerTextHeight, fitTypingMascot, resolveComposerLayout } from '../components/reed/composer-layout';

test('one layout policy distinguishes resting drafts from focused editing and recording', () => {
  const base = { focused: false, text: '', attachmentCount: 0, capturing: false, typingWhileCapturing: false };
  assert.equal(resolveComposerLayout(base), 'compact');
  assert.equal(resolveComposerLayout({ ...base, focused: true }), 'editing');
  for (const change of [{ text: '\n' }, { attachmentCount: 1 }]) {
    assert.equal(resolveComposerLayout({ ...base, ...change }), 'draft');
  }
  assert.equal(resolveComposerLayout({ ...base, capturing: true, text: 'draft', focused: true }), 'recording');
  assert.equal(resolveComposerLayout({ ...base, capturing: true, typingWhileCapturing: true }), 'editing');
  assert.equal(resolveComposerLayout({ ...base, typingWhileCapturing: true }), 'compact');
});

test('text grows immediately for Return, caps by available space, and clears stale measurements', () => {
  const base = { text: 'a', measuredHeight: 32, lineHeight: 24, inset: 4, maxLines: 8, budget: 400 };
  assert.equal(composerTextHeight(base).height, 32);
  assert.equal(composerTextHeight({ ...base, text: 'a\nb\nc' }).height, 80);
  assert.equal(composerTextHeight({ ...base, measuredHeight: 1000 }).height, 200);
  assert.equal(composerTextHeight({ ...base, measuredHeight: 1000, budget: 104 }).height, 104);
  assert.equal(composerTextHeight({ ...base, measuredHeight: 1000, text: '' }).height, 32);
  assert.equal(composerTextHeight({ ...base, text: 'a\nb', lineHeight: 48 }).height, 104);
  assert.equal(composerTextHeight({ ...base, budget: -30 }).height, 32);
});

test('keyboard overlap does not get subtracted twice when the host resizes', () => {
  assert.equal(composerKeyboardLift(300, 844, 844, 34), 266);
  assert.equal(composerKeyboardLift(300, 844, 544, 34), 0);
  assert.equal(composerKeyboardLift(300, 844, 644, 34), 66);
  assert.equal(composerKeyboardLift(0, 844, 844, 34, 12), 0);
});

test('typing mascot stays between both bounds and hides when less than 64 points fit', () => {
  for (const preferred of [-100, 200, 1000]) {
    const fit = fitTypingMascot(140, 360, preferred);
    assert.ok(fit.cy - fit.size / 2 >= 140);
    assert.ok(fit.cy + fit.size / 2 <= 360);
    assert.equal(fit.size, 96);
    assert.equal(fit.visible, true);
  }
  assert.deepEqual(fitTypingMascot(140, 204, 0), { cy: 172, size: 64, visible: true });
  assert.equal(fitTypingMascot(140, 203, 0).visible, false);
  assert.equal(fitTypingMascot(140, 100, 0).visible, false);
});
