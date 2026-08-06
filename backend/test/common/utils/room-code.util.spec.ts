import {
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  ROOM_CODE_PATTERN,
} from '@app/common/utils/room-code.util';
import { ROOM_CODE_ALPHABET } from '@app/common/constants/app.constants';

describe('room-code.util', () => {
  describe('generateRoomCode', () => {
    it('produces a 6 character code by default', () => {
      expect(generateRoomCode()).toHaveLength(6);
    });

    it('honours a requested length within the 6–8 range', () => {
      expect(generateRoomCode(7)).toHaveLength(7);
      expect(generateRoomCode(8)).toHaveLength(8);
    });

    it('clamps out-of-range lengths instead of producing an unusable code', () => {
      // A 2-character code would collide constantly; a 40-character one is not
      // shareable. Clamping keeps the contract the API documents.
      expect(generateRoomCode(2)).toHaveLength(6);
      expect(generateRoomCode(40)).toHaveLength(8);
    });

    it('only ever emits characters from the unambiguous alphabet', () => {
      for (let i = 0; i < 500; i += 1) {
        for (const char of generateRoomCode(8)) {
          expect(ROOM_CODE_ALPHABET).toContain(char);
        }
      }
    });

    it('excludes glyphs that are ambiguous when read aloud or from a screenshot', () => {
      const codes = Array.from({ length: 500 }, () => generateRoomCode(8)).join('');
      for (const ambiguous of ['I', 'O', '0', '1']) {
        expect(codes).not.toContain(ambiguous);
      }
    });

    it('always matches the documented pattern', () => {
      for (let i = 0; i < 200; i += 1) {
        expect(ROOM_CODE_PATTERN.test(generateRoomCode())).toBe(true);
      }
    });

    it('does not repeat itself over many draws', () => {
      // Not a strict guarantee — this asserts the generator is not degenerate
      // (e.g. a fixed seed), which a collision-retry loop cannot compensate for.
      const codes = new Set(Array.from({ length: 2_000 }, () => generateRoomCode(6)));
      expect(codes.size).toBeGreaterThan(1_950);
    });
  });

  describe('normalizeRoomCode', () => {
    it.each([
      ['ab12cd', 'AB12CD'],
      ['  ab12cd  ', 'AB12CD'],
      ['ab-12-cd', 'AB12CD'],
      ['AB 12 CD', 'AB12CD'],
      ['ab_12/cd', 'AB12CD'],
    ])('normalises %s to %s', (input, expected) => {
      expect(normalizeRoomCode(input)).toBe(expected);
    });

    it('returns an empty string when nothing usable remains', () => {
      expect(normalizeRoomCode('---')).toBe('');
    });
  });

  describe('isValidRoomCode', () => {
    it.each(['AB12CD', 'XY78PQ', 'ABCD1234'])('accepts %s', (code) => {
      expect(isValidRoomCode(code)).toBe(true);
    });

    it.each([
      ['AB12C', 'too short'],
      ['ABCD12345', 'too long'],
      ['ab12cd', 'lowercase'],
      ['AB-2CD', 'punctuation'],
      ['', 'empty'],
    ])('rejects %s (%s)', (code) => {
      expect(isValidRoomCode(code)).toBe(false);
    });
  });
});
