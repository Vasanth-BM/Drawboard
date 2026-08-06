import { randomInt } from 'node:crypto';

import { ROOM_CODE_ALPHABET } from '../constants/app.constants';

/**
 * Generates a human-shareable room code.
 *
 * `randomInt` is used rather than `Math.random` because room codes are the only
 * thing standing between a stranger and a board: a predictable PRNG would make
 * codes enumerable. The alphabet excludes `I`, `O`, `0` and `1` so that codes
 * survive being read aloud or typed from a screenshot.
 *
 * @param length code length, clamped to the 6–8 range required by the spec
 */
export const generateRoomCode = (length = 6): string => {
  const size = Math.min(8, Math.max(6, Math.trunc(length)));
  let code = '';
  for (let i = 0; i < size; i += 1) {
    code += ROOM_CODE_ALPHABET[randomInt(0, ROOM_CODE_ALPHABET.length)];
  }
  return code;
};

/** Matches a well-formed room code (already normalised to uppercase). */
export const ROOM_CODE_PATTERN = /^[A-Z0-9]{6,8}$/;

export const isValidRoomCode = (value: string): boolean => ROOM_CODE_PATTERN.test(value);

/** Normalises user input (`ab-12cd` → `AB12CD`) before lookup. */
export const normalizeRoomCode = (value: string): string =>
  value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
