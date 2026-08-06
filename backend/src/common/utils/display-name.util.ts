import { randomInt } from 'node:crypto';

const ADJECTIVES = [
  'Swift', 'Curious', 'Bright', 'Calm', 'Bold', 'Gentle', 'Clever', 'Lucky',
  'Quiet', 'Sunny', 'Brave', 'Nimble', 'Merry', 'Keen', 'Wandering', 'Radiant',
] as const;

const ANIMALS = [
  'Otter', 'Falcon', 'Panda', 'Heron', 'Lynx', 'Dolphin', 'Fox', 'Ibex',
  'Marten', 'Puffin', 'Tapir', 'Wombat', 'Osprey', 'Gecko', 'Badger', 'Kestrel',
] as const;

/**
 * Generates a friendly placeholder name for an anonymous participant
 * (e.g. `Swift Otter`).
 *
 * Anonymous users still need to be *distinguishable* in a participant list and
 * on a cursor label; "Guest 4" is far worse for that than a memorable pair.
 */
export const generateDisplayName = (): string =>
  `${ADJECTIVES[randomInt(0, ADJECTIVES.length)]} ${ANIMALS[randomInt(0, ANIMALS.length)]}`;

/** Trims, collapses whitespace and clamps a user-supplied name to 64 chars. */
export const sanitizeDisplayName = (value: string | undefined | null): string | null => {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/\s+/g, ' ').trim().slice(0, 64);
  return cleaned.length > 0 ? cleaned : null;
};
