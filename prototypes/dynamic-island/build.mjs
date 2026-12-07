// Builds prototypes/dynamic-island.html from source.html.
// The mascot is the app's own frame engine (components/reed/mascot/mascot-engine.ts), transpiled
// as is, so every face in the mockup is the face the app draws. Figtree is embedded so the file
// opens offline with the app's type. Run: node prototypes/dynamic-island/build.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const ts = require(`${root}node_modules/typescript`);

const engineSource = await readFile(`${root}components/reed/mascot/mascot-engine.ts`, 'utf8');
const { outputText } = ts.transpileModule(engineSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 },
});
const engine = `var ReedMascotEngine = (function () { var exports = {}; ${outputText}\nreturn exports; })();`;

const weights = [['400Regular', 400], ['500Medium', 500], ['600SemiBold', 600]];
const fonts = (await Promise.all(weights.map(async ([name, weight]) => {
  const data = await readFile(`${root}node_modules/@expo-google-fonts/figtree/${name}/Figtree_${name}.ttf`);
  return `@font-face{font-family:Figtree;font-weight:${weight};font-style:normal;font-display:block;src:url(data:font/ttf;base64,${data.toString('base64')}) format('truetype')}`;
}))).join('\n');

const source = await readFile(new URL('source.html', import.meta.url), 'utf8');
const html = source.replace('/*__FONTS__*/', () => fonts).replace('/*__ENGINE__*/', () => engine);
await writeFile(`${root}prototypes/dynamic-island.html`, html);
console.log(`prototypes/dynamic-island.html  ${(html.length / 1024).toFixed(0)} KB`);
