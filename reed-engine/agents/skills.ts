import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import { REED_SKILL_FILES } from '../assets.generated';

// Coaching procedures in the Agent Skills format (reed-skills/*/SKILL.md). The prompt
// lists each skill's name and description; the full procedure is read only when one fits.

export type SkillDoc = { name: string; description: string; content: string };
type Skill = SkillDoc;

export function loadSkills(files: Record<string, string> = REED_SKILL_FILES): Skill[] {
  return Object.entries(files)
    .filter(([path]) => path.endsWith('/SKILL.md'))
    .map(([path, content]) => {
      const frontmatter = /^---\n([\s\S]*?)\n---/.exec(content)?.[1] ?? '';
      const field = (key: string) => new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(frontmatter)?.[1]?.trim().replace(/^["']|["']$/g, '');
      return { name: field('name') ?? path.split('/').at(-2) ?? path, description: field('description') ?? '', content };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The skills shipped with the engine. */
export const REED_SKILLS = loadSkills();

export function skillsIndex(skills: Skill[]) {
  if (!skills.length) return '';
  return [
    '# Skills',
    'Procedures you can open with read_skill when the situation fits one:',
    ...skills.map(skill => `- ${skill.name}: ${skill.description}`),
  ].join('\n');
}

/** `onRead` hears each skill actually opened, so the turn can keep it mounted for the next few. */
export function readSkillTool(skills: Skill[], onRead?: (name: string) => void) {
  return tool(({ name }) => {
    const skill = skills.find(item => item.name === name);
    if (skill) onRead?.(skill.name);
    return skill ? skill.content : `No skill "${name}". Available: ${skills.map(item => item.name).join(', ')}.`;
  }, {
    name: 'read_skill',
    description: 'Open one of the skills listed in your instructions and read its full procedure.',
    schema: z.object({ name: z.string() }),
  });
}
