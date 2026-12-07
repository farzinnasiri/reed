import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import type { PhotoPort } from '../core/ports';
import { safely } from './data';

// The first reading of a photo is general. When it matters, Reed asks the vision model a specific
// question about it ("is the knee caving in on the third rep?", "what's the date on that screen?").

export function photoTools(photos: PhotoPort | undefined, hasPhotos: boolean) {
  if (!photos || !hasPhotos) return [];
  return [tool(({ photo, question }) => safely(() => photos.lookAgain(photo, question)), {
    name: 'look_again',
    description: 'Ask one specific question about a photo they sent (by its id from the prompt or the conversation) when the first reading doesn\'t answer what you need. Never ask about attractiveness, identity or a diagnosis.',
    schema: z.object({ photo: z.string().describe('The photo id, e.g. photo-k17...'), question: z.string().min(5).max(300) }),
  })];
}
