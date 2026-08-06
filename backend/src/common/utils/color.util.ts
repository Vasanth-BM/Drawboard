import { randomInt } from 'node:crypto';

import { PRESENCE_COLORS } from '../constants/app.constants';

export const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && HEX_COLOR_PATTERN.test(value);

/** Picks a presence colour for a new anonymous participant. */
export const randomPresenceColor = (): string =>
  PRESENCE_COLORS[randomInt(0, PRESENCE_COLORS.length)];

/**
 * Deterministic colour for a given user id.
 *
 * Used so a returning user keeps the same cursor colour across sessions even
 * when their stored profile is lost.
 */
export const colorForId = (id: string): string => {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return PRESENCE_COLORS[Math.abs(hash) % PRESENCE_COLORS.length];
};

/** Normalises to `#RRGGBB(AA)` uppercase, or returns null when unparseable. */
export const normalizeHexColor = (value: string): string | null => {
  if (!isHexColor(value)) return null;
  const hex = value.slice(1);
  if (hex.length === 3) {
    return `#${hex
      .split('')
      .map((char) => char + char)
      .join('')}`.toUpperCase();
  }
  return `#${hex}`.toUpperCase();
};
