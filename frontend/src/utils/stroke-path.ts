import type { StrokePointData } from '@/types/contract';

/**
 * Converts sampled pointer input into a smooth SVG path.
 *
 * Joining raw samples with straight lines produces visible faceting, because a
 * pointer emits points far enough apart to see. Instead each sample becomes the
 * *control* point of a quadratic curve whose endpoints are the midpoints of
 * adjacent samples — the classic freehand smoothing trick, and the same one
 * Fabric's own PencilBrush uses. It is C¹ continuous, needs no lookahead, and
 * costs one pass.
 */
export const buildSmoothPath = (points: StrokePointData[]): string => {
  if (points.length === 0) return '';

  const [first] = points;

  // A tap with no movement still has to leave a mark. A zero-length segment
  // with a round line cap renders as a dot; an empty path renders as nothing.
  if (points.length === 1) {
    return `M ${first.x} ${first.y} L ${first.x + 0.01} ${first.y}`;
  }

  if (points.length === 2) {
    return `M ${first.x} ${first.y} L ${points[1].x} ${points[1].y}`;
  }

  let path = `M ${first.x} ${first.y}`;

  for (let i = 1; i < points.length - 1; i += 1) {
    const current = points[i];
    const next = points[i + 1];
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    path += ` Q ${current.x} ${current.y} ${midX} ${midY}`;
  }

  const last = points[points.length - 1];
  path += ` L ${last.x} ${last.y}`;

  return path;
};

/** Strokes a point list onto a 2D context using the same smoothing. */
export const traceSmoothPath = (
  ctx: CanvasRenderingContext2D,
  points: StrokePointData[],
): void => {
  if (points.length === 0) return;

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);

  if (points.length === 1) {
    ctx.lineTo(points[0].x + 0.01, points[0].y);
    return;
  }

  if (points.length === 2) {
    ctx.lineTo(points[1].x, points[1].y);
    return;
  }

  for (let i = 1; i < points.length - 1; i += 1) {
    const current = points[i];
    const next = points[i + 1];
    ctx.quadraticCurveTo(current.x, current.y, (current.x + next.x) / 2, (current.y + next.y) / 2);
  }

  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
};

/**
 * Drops samples closer than `minDistance` to the previous one.
 *
 * A stationary pointer emits events at the device's polling rate, which would
 * otherwise pile up hundreds of identical points into a stroke — inflating the
 * payload and, worse, making the smoothing curve wobble around a single spot.
 */
export const shouldSamplePoint = (
  previous: StrokePointData | undefined,
  next: StrokePointData,
  minDistance = 1.4,
): boolean => {
  if (!previous) return true;
  return Math.hypot(next.x - previous.x, next.y - previous.y) >= minDistance;
};

/** Squared distance from point `p` to segment `a`–`b`. Used for eraser hit tests. */
export const distanceToSegmentSquared = (
  p: StrokePointData,
  a: StrokePointData,
  b: StrokePointData,
): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
  }

  // Projection parameter, clamped so the nearest point stays on the segment.
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;

  return (p.x - projX) ** 2 + (p.y - projY) ** 2;
};
