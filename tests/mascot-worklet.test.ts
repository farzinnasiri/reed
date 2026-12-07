import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { computeMascotFrame, createMascotRuntime, setMascotExpression } from '../components/reed/mascot/mascot-engine';

const require = createRequire(import.meta.url);
const { transformSync } = require('@babel/core') as {
  transformSync(code: string, options: {
    filename: string; configFile: false; babelrc: false; plugins: string[];
  }): { code?: string } | null;
};

test('mascot initialization sends a compiled modifier to the native UI runtime', () => {
  const filename = 'components/reed/mascot/reed-mascot.tsx';
  const source = ts.createSourceFile(filename, readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let callback: string | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'frame'
      && node.initializer && ts.isCallExpression(node.initializer)
      && node.initializer.expression.getText(source) === 'useDerivedValue') {
      callback = node.initializer.arguments[0].getText(source);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(callback, 'exercise the actual mascot updater');
  const code = transformSync(`useDerivedValue(${callback})`, {
    filename, configFile: false, babelrc: false, plugins: ['react-native-worklets/plugin'],
  })?.code;
  assert.ok(code);

  type Worklet = (() => unknown) & { __workletHash?: number; __initData: { code: string } };
  type Runtime = ReturnType<typeof createMascotRuntime>;
  const pending: (((value: Runtime) => Runtime) & { __workletHash?: number })[] = [];
  const current = createMascotRuntime('idle', 10000);
  const initial = { frame: computeMascotFrame(current, 10000, false, 0.8) };
  const shared = <T,>(value: T) => ({ get: () => value });
  let onUI = false;
  let updater!: Worklet;
  const context = {
    global: { Error },
    // Reanimated runs the updater once on JS before installing the UI mapper.
    useDerivedValue(fn: Worklet) { updater = fn; assert.equal(fn(), initial.frame); },
    clock: shared(11000), desiredExpression: shared('thinking'), gazeX: undefined, gazeY: undefined,
    initial, speed: shared(1.5), reduced: false, transitionMs: shared(400), bodyTravel: 0.8,
    setMascotExpression, computeMascotFrame,
    runtime: { modify(fn: typeof pending[number]) {
      if (onUI) fn(current);
      else pending.push(fn);
    } },
  };
  runInNewContext(code, context);
  assert.equal(pending.length, 1);
  assert.equal(typeof pending[0].__workletHash, 'number',
    '[Worklets] Tried to synchronously call a Remote Function. Called "anonymous" on the UI Runtime.');
  pending[0](current);
  assert.equal(current.speed, 1.5);
  assert.equal(current.name, 'thinking');

  // Run the serialized UI updater too, where modify is synchronous and must return the new frame.
  onUI = true;
  const uiUpdater = runInNewContext(`(${updater.__initData.code})`, context);
  const frame = uiUpdater.call(updater);
  assert.notDeepEqual(frame, initial.frame);
});

test('pausing the native glow sends a compiled modifier from the JS effect to UI', () => {
  const filename = 'components/reed/presence/reed-glow-field.native.tsx';
  const source = ts.createSourceFile(filename, readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let callback: string | undefined;
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'useEffect'
      && node.arguments[0]?.getText(source).includes('frame.modify')) {
      callback = node.arguments[0].getText(source);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(callback);
  const code = transformSync(`useEffect(${callback})`, {
    filename, configFile: false, babelrc: false, plugins: ['react-native-worklets/plugin'],
  })?.code;
  assert.ok(code);
  const modifiers: { __workletHash?: number }[] = [];
  runInNewContext(code, {
    global: { Error }, useEffect: (effect: () => void) => effect(), active: false,
    frames: { setActive() {} }, lastDraw: { set() {} },
    frame: { modify: (modifier: typeof modifiers[number]) => modifiers.push(modifier) },
    state: { get: () => 'resting' }, heroY: null, glowTarget: () => ({}),
  });
  assert.equal(modifiers.length, 1);
  assert.equal(typeof modifiers[0].__workletHash, 'number',
    '[Worklets] Tried to synchronously call a Remote Function in the glow pause effect.');
});
