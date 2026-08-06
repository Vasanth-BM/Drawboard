import {
  boundsIntersect,
  computeBounds,
  flattenPoints,
  inflatePoints,
  simplifyPoints,
} from '@app/common/utils/stroke-geometry.util';
import type { StrokePointData } from '@app/shared/types/drawing.types';

describe('stroke-geometry.util', () => {
  describe('flattenPoints / inflatePoints', () => {
    it('round-trips a stroke', () => {
      const points: StrokePointData[] = [
        { x: 10.5, y: 20.25, p: 0.75 },
        { x: 30, y: 40, p: 0.5 },
      ];

      expect(inflatePoints(flattenPoints(points))).toEqual(points);
    });

    it('defaults missing pressure to 0.5 rather than dropping the point', () => {
      expect(inflatePoints(flattenPoints([{ x: 1, y: 2 }]))).toEqual([{ x: 1, y: 2, p: 0.5 }]);
    });

    it('rounds coordinates to two decimals to keep the payload small', () => {
      expect(flattenPoints([{ x: 1.23456, y: 2.98765, p: 0.5 }])).toEqual([1.23, 2.99, 0.5]);
    });

    it('produces exactly three numbers per point', () => {
      const points = Array.from({ length: 7 }, (_, i) => ({ x: i, y: i, p: 0.5 }));
      expect(flattenPoints(points)).toHaveLength(21);
    });

    it('returns an empty array for a non-array payload', () => {
      // Guards the read path against a corrupt or legacy JSONB value: rendering
      // must degrade to "no stroke", never throw during a board replay.
      expect(inflatePoints(null)).toEqual([]);
      expect(inflatePoints('nonsense')).toEqual([]);
      expect(inflatePoints({ x: 1 })).toEqual([]);
    });

    it('ignores a trailing partial triple', () => {
      expect(inflatePoints([1, 2, 0.5, 9, 9])).toEqual([{ x: 1, y: 2, p: 0.5 }]);
    });

    it('skips points with non-finite coordinates', () => {
      expect(inflatePoints([Number.NaN, 2, 0.5, 3, 4, 0.5])).toEqual([{ x: 3, y: 4, p: 0.5 }]);
    });
  });

  describe('computeBounds', () => {
    it('computes the axis aligned bounding box', () => {
      expect(
        computeBounds([
          { x: 10, y: 50 },
          { x: -5, y: 20 },
          { x: 30, y: 5 },
        ]),
      ).toEqual({ minX: -5, minY: 5, maxX: 30, maxY: 50 });
    });

    it('returns a zero box for an empty stroke instead of ±Infinity', () => {
      // ±Infinity in these columns would poison every viewport-culling query
      // for the whole room.
      expect(computeBounds([])).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 });
    });

    it('handles a single point', () => {
      expect(computeBounds([{ x: 7, y: 9 }])).toEqual({ minX: 7, minY: 9, maxX: 7, maxY: 9 });
    });
  });

  describe('simplifyPoints', () => {
    it('collapses collinear points', () => {
      const straightLine = Array.from({ length: 50 }, (_, i) => ({ x: i, y: i }));
      const simplified = simplifyPoints(straightLine, 0.6);

      expect(simplified).toHaveLength(2);
      expect(simplified[0]).toEqual({ x: 0, y: 0 });
      expect(simplified[1]).toEqual({ x: 49, y: 49 });
    });

    it('keeps points that carry the shape', () => {
      const corner = [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 50 },
      ];
      expect(simplifyPoints(corner, 0.6)).toHaveLength(3);
    });

    it('always preserves the first and last point', () => {
      const noisy = Array.from({ length: 200 }, (_, i) => ({ x: i, y: Math.sin(i / 5) * 20 }));
      const simplified = simplifyPoints(noisy, 1);

      expect(simplified[0]).toEqual(noisy[0]);
      expect(simplified[simplified.length - 1]).toEqual(noisy[noisy.length - 1]);
    });

    it('reduces a realistic captured stroke substantially', () => {
      const dense = Array.from({ length: 400 }, (_, i) => ({
        x: i * 0.4,
        y: Math.sin(i / 30) * 40,
      }));

      expect(simplifyPoints(dense, 0.6).length).toBeLessThan(dense.length * 0.5);
    });

    it('returns short strokes untouched', () => {
      const two = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
      expect(simplifyPoints(two)).toBe(two);
    });

    it('does not blow the stack on a very long stroke', () => {
      // The implementation is iterative for exactly this reason — a recursive
      // RDP overflows somewhere in the low tens of thousands of points. The
      // input is a smooth curve rather than a zig-zag: a zig-zag drives RDP
      // into its O(n²) worst case and makes this test take minutes without
      // testing anything extra.
      const huge = Array.from({ length: 20_000 }, (_, i) => ({
        x: i * 0.5,
        y: Math.sin(i / 200) * 80,
      }));
      expect(() => simplifyPoints(huge, 0.5)).not.toThrow();
    });

    it('is a no-op when epsilon is zero', () => {
      const points = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }];
      expect(simplifyPoints(points, 0)).toBe(points);
    });
  });

  describe('boundsIntersect', () => {
    const box = { minX: 0, minY: 0, maxX: 10, maxY: 10 };

    it('detects overlap', () => {
      expect(boundsIntersect(box, { minX: 5, minY: 5, maxX: 15, maxY: 15 })).toBe(true);
    });

    it('treats edge contact as intersecting', () => {
      expect(boundsIntersect(box, { minX: 10, minY: 10, maxX: 20, maxY: 20 })).toBe(true);
    });

    it('rejects disjoint boxes', () => {
      expect(boundsIntersect(box, { minX: 11, minY: 11, maxX: 20, maxY: 20 })).toBe(false);
    });
  });
});
