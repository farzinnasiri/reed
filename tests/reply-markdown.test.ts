import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { themeForAccent } from '../design/system';
import { platformModule } from './helpers/platform-module';

const dom = new JSDOM('<div id="root"></div>');
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true, __DEV__: false,
});

// Exercise the installed renderer and WASM parser, replacing only the native host and app context.
const native = {
  Platform: { OS: 'web' },
  processColor: (color: string) => color,
  View: ({ children, style }: { children: ReactNode; style: object }) => createElement('div', { style }, children),
  Linking: { openURL: async (url: string) => { opened.push(url); } },
};
const opened: string[] = [];
let theme = themeForAccent('blue');
const libraryMocks = {
  'react-native': native,
  // The test loader resolves files, so supply the library's directory entry explicitly.
  './renderers': platformModule('node_modules/react-native-enriched-markdown/src/web/renderers/index.tsx', { 'react-native': native }),
};
const library = platformModule('node_modules/react-native-enriched-markdown/src/index.web.tsx', libraryMocks);
const { ReplyMarkdown } = platformModule<{ ReplyMarkdown: ComponentType<{ text: string }> }>(
  'components/reed/thread/reply-markdown.tsx', {
    'react-native': native,
    'react-native-enriched-markdown': library,
    '@/design/provider': { useReedTheme: () => ({ theme }) },
    '@/components/ui/reed-text': {
      ReedText: ({ children, accessibilityRole }: { children: ReactNode; accessibilityRole?: string }) =>
        createElement('span', { role: accessibilityRole }, children),
    },
    './client-observability': { startClientWideEvent: () => ({ end() {}, fail() {} }) },
  },
);

test('coach replies render rich Markdown, keep theme updates, and leave task lists read-only', async () => {
  const root = createRoot(document.getElementById('root')!);
  const text = '## Next session\n\nDo **three sets**, *comfortably*.\nKeep $20 for lunch.\n\n'
    + '- Squat\n  - Warm up first\n- Row\n\n'
    + '| Exercise | Sets |\n| --- | --- |\n| Squat | 3 |\n\n'
    + '- [ ] Log the session\n\n[Source](https://example.com/training)';
  try {
    await act(async () => root.render(createElement(ReplyMarkdown, { text })));
    // The actual library initializes WASM and commits the parsed document asynchronously.
    for (let i = 0; i < 100 && !document.querySelector('table'); i++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    }
    assert.equal(document.querySelector('h2')?.textContent, 'Next session');
    assert.equal(document.querySelector('strong')?.textContent, 'three sets');
    assert.equal(document.querySelector('em')?.textContent, 'comfortably');
    assert.ok(document.querySelector('ul ul'), 'nested list retains its structure');
    assert.equal(document.querySelector('td')?.textContent, 'Squat');
    assert.ok(document.body.textContent?.includes('$20'));
    assert.ok(document.querySelector('p br'), 'single newlines keep existing reply line breaks');
    const paragraph = document.querySelector('p')!;
    assert.equal(paragraph.style.fontFamily, theme.typography.voice.fontFamily);
    assert.equal(paragraph.style.lineHeight, `${theme.typography.voice.lineHeight}px`);
    const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    assert.equal(checkbox.getAttribute('aria-disabled'), 'true');
    assert.equal(checkbox.readOnly, true);
    await act(async () => { checkbox.click(); });
    assert.equal(checkbox.checked, false);

    const link = document.querySelector('a')!;
    assert.ok(link.style.color);
    await act(async () => { link.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })); });
    assert.deepEqual(opened, ['https://example.com/training']);
    const previousLinkColor = link.style.color;
    theme = themeForAccent('rose');
    await act(async () => root.render(createElement(ReplyMarkdown, { text })));
    assert.notEqual(document.querySelector('a')!.style.color, previousLinkColor);

    // Recycled/history rows may change text while parsing is pending; the latest reply must win.
    await act(async () => root.render(createElement(ReplyMarkdown, { text: 'Old reply **unfinished' })));
    await act(async () => root.render(createElement(ReplyMarkdown, { text: 'New reply **complete**' })));
    assert.equal(document.querySelector('p')?.textContent, 'New reply complete');
    assert.equal(document.querySelector('table'), null);

    await act(async () => root.render(createElement(ReplyMarkdown, { text: '[Unsupported](reed://workout)' })));
    await act(async () => {
      document.querySelector('a')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    assert.deepEqual(opened, ['https://example.com/training']);
    assert.equal(document.querySelector('[role="alert"]')?.textContent, 'Could not open this link.');
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
