import type { StrokeBounds, StrokePointData } from '../../shared/types/drawing.types';

/**
 * Geometry helpers for stroke storage.
 *
 * Points travel over the wire as objects (`{x, y, p}`) because that keeps DTO
 * validation readable, but they are *stored* as a flat `[x, y, p, ...]` array.
 * A flat array of numbers is roughly 3× smaller in JSONB than an array of
 * objects with repeated keys, which matters when a busy board holds tens of
 * thousands of strokes.
 */

const round = (value: number, precision = 2): number => {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
};

export const flattenPoints = (points: StrokePointData[]): number[] => {
  const flat: number[] = new Array(points.length * 3);
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i];
    flat[i * 3] = round(point.x);
    flat[i * 3 + 1] = round(point.y);
    flat[i * 3 + 2] = round(point.p ?? 0.5, 3);
  }
  return flat;
};

export const inflatePoints = (flat: unknown): StrokePointData[] => {
  if (!Array.isArray(flat)) return [];
  const points: StrokePointData[] = [];
  for (let i = 0; i + 2 < flat.length; i += 3) {
    const x = Number(flat[i]);
    const y = Number(flat[i + 1]);
    const p = Number(flat[i + 2]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push({ x, y, p: Number.isFinite(p) ? p : 0.5 });
  }
  return points;
};

/** Axis aligned bounding box. Returns a zero-box for an empty stroke. */
export const computeBounds = (points: StrokePointData[]): StrokeBounds => {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }

  return { minX: round(minX), minY: round(minY), maxX: round(maxX), maxY: round(maxY) };
};

/**
 * Ramer–Douglas–Peucker simplification.
 *
 * Pointer devices emit far more samples than a stroke needs. Simplifying before
 * persisting typically removes 50–70% of the points with no visible difference,
 * which shrinks both the database and every future replay.
 *
 * @param points  raw samples
 * @param epsilon maximum allowed deviation in board units
 */
export const simplifyPoints = (points: StrokePointData[], epsilon = 0.6): StrokePointData[] => {
  if (points.length <= 2 || epsilon <= 0) return points;

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  // Iterative implementation — a recursive one blows the stack on long strokes.
  const stack: Array<[number, number]> = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [first, last] = stack.pop() as [number, number];
    if (last <= first + 1) continue;

    const start = points[first];
    const end = points[last];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const segmentLength = Math.hypot(dx, dy);

    let maxDistance = -1;
    let index = -1;

    for (let i = first + 1; i < last; i += 1) {
      const point = points[i];
      const distance =
        segmentLength === 0
          ? Math.hypot(point.x - start.x, point.y - start.y)
          : Math.abs(dy * point.x - dx * point.y + end.x * start.y - end.y * start.x) /
            segmentLength;

      if (distance > maxDistance) {
        maxDistance = distance;
        index = i;
      }
    }

    if (maxDistance > epsilon && index > 0) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }

  const result: StrokePointData[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) result.push(points[i]);
  }
  return result;
};

/** True when the axis aligned boxes of two strokes overlap (broad-phase hit test). */
export const boundsIntersect = (a: StrokeBounds, b: StrokeBounds): boolean =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
