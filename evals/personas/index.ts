import type { PersonaKey, PersonaSnapshot } from '../types';
import { alex } from './alex';
import { john } from './john';

export const PERSONAS: Record<PersonaKey, PersonaSnapshot> = { john, alex };
