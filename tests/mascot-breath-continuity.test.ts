import assert from 'node:assert/strict';
import test from 'node:test';
import { computeMascotFrame, createMascotRuntime, setMascotExpression } from '../components/reed/mascot/mascot-engine';

test('eyes-to-line transitions keep breathing continuous at real wall-clock timestamps', () => {
  for (const start of [1_800_000_000_000, 1_800_000_123_456, 10_000]) {
    for (const name of ['listening', 'focused'] as const) {
      const runtime = createMascotRuntime(name, start);
      runtime.nextBlinkAt = Infinity;
      let previousY = computeMascotFrame(runtime, start, false, 0.8).coreMatrix[5];
      setMascotExpression(runtime, 'idle', start, false);
      for (let elapsed = 0; elapsed <= 1000; elapsed += 16) {
        const frame = computeMascotFrame(runtime, start + elapsed, false, 0.8);
        const y = frame.coreMatrix[5];
        assert.ok(Math.abs(y - previousY) < 0.2,
          `${name} → idle vibrated by ${Math.abs(y - previousY).toFixed(3)} points in 16ms at ${elapsed}ms`);
        previousY = y;
      }
    }
  }
});

test('changing breathing tempo at the same frame does not change its position', () => {
  const start = 1_800_000_123_456;
  const runtime = createMascotRuntime('idle', start);
  runtime.nextBlinkAt = Infinity;
  const before = computeMascotFrame(runtime, start + 750, false).coreMatrix[5];
  runtime.speed = 1.5;
  const after = computeMascotFrame(runtime, start + 750, false).coreMatrix[5];
  assert.equal(after, before, 'a tempo change changes future motion, not the current breath phase');
});

test('a runtime retained by Fast Refresh acquires its phase without invalid geometry', () => {
  const runtime = createMascotRuntime('listening', 1_800_000_000_000);
  const retained: Partial<typeof runtime> = runtime;
  delete retained.breathPhase;
  delete retained.breathUpdatedAt;
  setMascotExpression(runtime, 'idle', 1_800_000_000_500, false);
  const frame = computeMascotFrame(runtime, 1_800_000_000_516, false);
  assert.ok(frame.coreMatrix.every(Number.isFinite));
  assert.ok(Number.isFinite(runtime.breathPhase));
});
