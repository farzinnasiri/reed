// Generated UI that Reed can attach to a message. The model writes OpenUI Lang on the server;
// the server parses and validates it into this tree; the app renders the tree with its own
// components. This file has no dependencies so the React Native app can import it.

export type ReedUiNode =
  | { type: 'Stack'; children: ReedUiNode[] }
  | { type: 'Choices'; prompt?: string; options: string[] }
  | { type: 'Scale'; label: string; min: number; max: number; step: number; unit?: string; start?: number }
  | { type: 'Stats'; items: Array<{ label: string; value: string; note?: string }> }
  | { type: 'Bars'; title?: string; unit?: string; items: Array<{ label: string; value: number }> }
  | { type: 'Steps'; title?: string; items: string[] }
  | { type: 'Callout'; tone: 'info' | 'caution'; text: string };

export type ReedUi = { version: 1; root: ReedUiNode };

const MAX_NODES = 12;
const MAX_TEXT = 220;
const MAX_ITEMS = 10;

const text = (value: unknown, max = MAX_TEXT) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Checks and trims a tree from any source. Returns null when nothing usable is left. */
export function sanitizeReedUi(value: unknown): ReedUi | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as { version?: unknown; root?: unknown };
  if (record.version !== 1) return null;
  let budget = MAX_NODES;
  const root = sanitizeNode(record.root, () => budget-- > 0, 0);
  return root ? { version: 1, root } : null;
}

function sanitizeNode(value: unknown, take: () => boolean, depth: number): ReedUiNode | null {
  if (!value || typeof value !== 'object' || depth > 3 || !take()) return null;
  const node = value as Record<string, unknown>;
  switch (node.type) {
    case 'Stack': {
      const children = Array.isArray(node.children)
        ? node.children.map(child => sanitizeNode(child, take, depth + 1)).filter((child): child is ReedUiNode => child !== null)
        : [];
      return children.length ? { type: 'Stack', children } : null;
    }
    case 'Choices': {
      const options = Array.isArray(node.options) ? [...new Set(node.options.map(option => text(option, 40)).filter((option): option is string => option !== null))].slice(0, 6) : [];
      if (options.length < 2) return null;
      const prompt = text(node.prompt);
      return { type: 'Choices', options, ...(prompt ? { prompt } : {}) };
    }
    case 'Scale': {
      const label = text(node.label, 80);
      const min = num(node.min);
      const max = num(node.max);
      const step = num(node.step) ?? 1;
      if (!label || min === null || max === null || max <= min || step <= 0 || (max - min) / step > 400) return null;
      const unit = text(node.unit, 12);
      const start = num(node.start);
      return { type: 'Scale', label, min, max, step, ...(unit ? { unit } : {}), ...(start !== null && start >= min && start <= max ? { start } : {}) };
    }
    case 'Stats': {
      const items = Array.isArray(node.items) ? node.items.flatMap(item => {
        const row = item as Record<string, unknown>;
        const label = text(row?.label, 40);
        const value = text(typeof row?.value === 'number' ? String(row.value) : row?.value, 24);
        const note = text(row?.note, 60);
        return label && value ? [{ label, value, ...(note ? { note } : {}) }] : [];
      }).slice(0, 4) : [];
      return items.length ? { type: 'Stats', items } : null;
    }
    case 'Bars': {
      const items = Array.isArray(node.items) ? node.items.flatMap(item => {
        const row = item as Record<string, unknown>;
        const label = text(row?.label, 24);
        const value = num(row?.value);
        return label && value !== null && value >= 0 ? [{ label, value }] : [];
      }).slice(0, 14) : [];
      if (items.length < 2) return null;
      const title = text(node.title, 60);
      const unit = text(node.unit, 12);
      return { type: 'Bars', items, ...(title ? { title } : {}), ...(unit ? { unit } : {}) };
    }
    case 'Steps': {
      const items = Array.isArray(node.items) ? node.items.map(item => text(item)).filter((item): item is string => item !== null).slice(0, MAX_ITEMS) : [];
      if (!items.length) return null;
      const title = text(node.title, 60);
      return { type: 'Steps', items, ...(title ? { title } : {}) };
    }
    case 'Callout': {
      const body = text(node.text, 400);
      return body ? { type: 'Callout', tone: node.tone === 'caution' ? 'caution' : 'info', text: body } : null;
    }
    default:
      return null;
  }
}

/** One line about what an interface showed, for the conversation history and the voice. */
export function describeReedUi(ui: ReedUi): string {
  const describe = (node: ReedUiNode): string => {
    switch (node.type) {
      case 'Stack': return node.children.map(describe).join('; ');
      case 'Choices': return `${node.prompt ? `"${node.prompt}" ` : ''}choices: ${node.options.join(' / ')}`;
      case 'Scale': return `a ${node.min}-${node.max}${node.unit ? ` ${node.unit}` : ''} scale for ${node.label}`;
      case 'Stats': return `numbers: ${node.items.map(item => `${item.label} ${item.value}`).join(', ')}`;
      case 'Bars': return `a chart${node.title ? ` "${node.title}"` : ''}`;
      case 'Steps': return `steps${node.title ? ` "${node.title}"` : ''}: ${node.items.length}`;
      case 'Callout': return `a note: ${node.text.slice(0, 80)}`;
    }
  };
  return describe(ui.root);
}
