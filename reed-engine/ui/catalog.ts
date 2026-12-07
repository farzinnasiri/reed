import { createLibrary, createParser, defineComponent, type ElementNode } from '@openuidev/lang-core';
import { z } from 'zod/v4';
import { sanitizeReedUi, type ReedUi } from './types';

// The components Reed may compose, described with OpenUI's library format. OpenUI writes the
// prompt section that teaches the model the language and parses what the model writes. We render
// the result ourselves on React Native, so components here carry no renderer.

const Choices = defineComponent({
  name: 'Choices',
  description: 'Buttons the person taps to answer. Tapping sends the option as their reply. Use when the answer is one of a few options.',
  props: z.object({
    prompt: z.string().optional().describe('Short question above the options'),
    options: z.array(z.string()).describe('2 to 6 short options, each under 40 characters, written as the person would say them'),
  }),
  component: null,
});

const Scale = defineComponent({
  name: 'Scale',
  description: 'A number the person picks with a slider and sends, like soreness 0-10 or hours slept.',
  props: z.object({
    label: z.string().describe('What the number is'),
    min: z.number(),
    max: z.number(),
    step: z.number().optional().describe('Defaults to 1'),
    unit: z.string().optional(),
    start: z.number().optional().describe('Where the slider starts'),
  }),
  component: null,
});

const Stats = defineComponent({
  name: 'Stats',
  description: 'Up to four key numbers side by side. Only real numbers from the data.',
  props: z.object({
    items: z.array(z.object({ label: z.string(), value: z.string(), note: z.string().optional() })),
  }),
  component: null,
});

const Bars = defineComponent({
  name: 'Bars',
  description: 'A small bar chart for a comparison or trend, e.g. sessions per week. Only real numbers from the data.',
  props: z.object({
    title: z.string().optional(),
    unit: z.string().optional(),
    items: z.array(z.object({ label: z.string(), value: z.number() })),
  }),
  component: null,
});

const Steps = defineComponent({
  name: 'Steps',
  description: 'A short ordered list, like a warm-up or what to do this week.',
  props: z.object({ title: z.string().optional(), items: z.array(z.string()) }),
  component: null,
});

const Callout = defineComponent({
  name: 'Callout',
  description: 'One highlighted line. Use caution only for safety.',
  props: z.object({ tone: z.enum(['info', 'caution']), text: z.string() }),
  component: null,
});

const Stack = defineComponent({
  name: 'Stack',
  description: 'Root container. Holds the other components in order.',
  props: z.object({
    children: z.array(z.union([Choices.ref, Scale.ref, Stats.ref, Bars.ref, Steps.ref, Callout.ref])),
  }),
  component: null,
});

export const reedUiLibrary = createLibrary({ components: [Stack, Choices, Scale, Stats, Bars, Steps, Callout], root: 'Stack' });

const parser = createParser(reedUiLibrary.toJSONSchema(), 'Stack');

/** The part of the system prompt that teaches the model to write Reed UI. */
export function reedUiPrompt() {
  return reedUiLibrary.prompt({
    preamble: 'You can attach a small interface to your reply with the show_ui tool. Write it in OpenUI Lang using only these components.',
    additionalRules: [
      'Keep it small: one Stack with one to three children.',
      'The interface supports the message; it never replaces what you say.',
      'Never invent numbers. Stats and Bars show only values you got from tools.',
    ],
    examples: [
      'root = Stack([q])\nq = Choices("How does the knee feel?", ["Sharp pain", "Dull ache", "Feels fine"])',
      'root = Stack([w])\nw = Bars("Sessions per week", "sessions", [{label: "Sep 1", value: 3}, {label: "Sep 8", value: 2}, {label: "Sep 15", value: 4}])',
    ],
    toolCalls: false,
    bindings: false,
  });
}

export type ParsedUi = { ok: true; ui: ReedUi } | { ok: false; errors: string[] };

/** Parses OpenUI Lang into Reed's UI tree. Errors are returned so the model can fix them. */
export function parseReedUi(program: string): ParsedUi {
  let result;
  try {
    result = parser.parse(program.slice(0, 4_000));
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : 'Could not parse the program.'] };
  }
  const errors = result.meta.errors.filter(error => error.severity !== 'warning').map(error => `${error.component}${error.path}: ${error.message}`);
  if (!result.root) return { ok: false, errors: errors.length ? errors : ['No root Stack was produced.'] };
  const ui = sanitizeReedUi({ version: 1, root: toNode(result.root) });
  if (!ui) return { ok: false, errors: [...errors, 'Nothing usable was left after validation. Check option counts and values.'] };
  return { ok: true, ui };
}

function toNode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toNode);
  if (!value || typeof value !== 'object') return value;
  const element = value as ElementNode;
  if (element.type === 'element') {
    const props = Object.fromEntries(Object.entries(element.props).map(([key, prop]) => [key, toNode(prop)]));
    return { type: element.typeName, ...props };
  }
  return Object.fromEntries(Object.entries(value).map(([key, prop]) => [key, toNode(prop)]));
}
