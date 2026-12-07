/**
 * Reed's faces for the workout Live Activity (Dynamic Island and Lock Screen), drawn by the app's own
 * mascot engine. The extension can't run the engine, so each face ships as a still PNG: settled, with
 * reduced motion, blinks off and the body pinned so only the face moves inside the orb.
 *
 *   pnpm exec tsx scripts/render-live-activity-faces.ts
 *
 * The app copies these into the shared app group at runtime (lib/live-activity/faces.native.ts).
 */
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import {
  computeMascotFrame,
  createMascotRuntime,
  setMascotExpression,
  type MascotExpression,
  type MascotFrame,
} from '../components/reed/mascot/mascot-engine';
import { WORKOUT_ACTIVITY_FACES } from '../lib/live-activity/workout-activity';

const sharp = createRequire(import.meta.url)('sharp') as typeof import('sharp');
// 64 pt at 3x: the largest size the activity draws (the lock-screen card).
const SIZE = 192;
const START = 1_000_000;

function settled(name: MascotExpression): MascotFrame {
  const runtime = createMascotRuntime('idle', START);
  setMascotExpression(runtime, name, START, true);
  runtime.nextBlinkAt = Infinity;
  runtime.queuedBlinkAt = Infinity;
  return computeMascotFrame(runtime, START + 3200, true, 0);
}

type Stroke = { d: string; opacity: number; width: number };
const stroke = (item: Stroke, color = 'url(#aperture)') => item.opacity > 0.001
  ? `<path d="${item.d}" fill="none" stroke="${color}" stroke-width="${item.width}" stroke-linecap="round" stroke-linejoin="round" opacity="${item.opacity}"/>` : '';
const strokes = (opacity: number, items: { d: string; width: number }[]) => items.map(item => stroke({ ...item, opacity })).join('');

function face(name: MascotExpression) {
  const f = settled(name);
  const ring = f.ring.opacity > 0.001
    ? `<circle r="${f.ring.r}" fill="none" stroke="url(#aperture)" stroke-width="${f.ring.width}" stroke-linecap="round" ${f.ring.dash ? `stroke-dasharray="${f.ring.dash.join(' ')}"` : ''} transform="${f.ring.transform}" opacity="${f.ring.opacity}"/>` : '';
  // The island is pure black, so the orb's ink is a step lighter and its rim a little brighter than
  // the app icon's, or the orb disappears into the island and only the eyes are left.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="-66 -66 132 132"><defs>
<linearGradient id="ink" gradientUnits="userSpaceOnUse" x1="-54" y1="-58" x2="56" y2="58"><stop offset="0" stop-color="#1a1b20"/><stop offset=".55" stop-color="#101115"/><stop offset="1" stop-color="#0a0b0d"/></linearGradient>
<linearGradient id="rim" gradientUnits="userSpaceOnUse" x1="-55" y1="34" x2="32" y2="-56"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".42" stop-color="#fff" stop-opacity=".42"/><stop offset=".72" stop-color="#d9dce2" stop-opacity=".14"/><stop offset="1" stop-color="#d9dce2" stop-opacity="0"/></linearGradient>
<linearGradient id="aperture" gradientUnits="userSpaceOnUse" x1="-36" x2="36" y1="0" y2="0"><stop offset="0" stop-color="#d9dce2"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#d9dce2"/></linearGradient></defs>
<circle r="65" fill="url(#ink)"/><path d="M -55 34 A 64.25 64.25 0 0 1 32 -56" fill="none" stroke="url(#rim)" stroke-linecap="round" stroke-width="2"/>
<g transform="${f.aperture}">${stroke(f.track, '#fff')}${stroke(f.meter)}${stroke(f.main)}${stroke(f.second)}${stroke(f.wave)}${strokes(f.focus.opacity, f.focus.corners)}${ring}</g>
${f.accents.map(accent => stroke(accent)).join('')}</svg>`;
}

async function main() {
  await mkdir('assets/live-activity', { recursive: true });
  for (const name of WORKOUT_ACTIVITY_FACES) {
    await sharp(Buffer.from(face(name))).png().toFile(`assets/live-activity/${name}.png`);
  }
  console.log(`Rendered ${WORKOUT_ACTIVITY_FACES.length} Live Activity faces into assets/live-activity.`);
}
void main();
