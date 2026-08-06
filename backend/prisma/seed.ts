/**
 * Development seed.
 *
 * Creates a demo board with a few users and a drawing already on it, so a fresh
 * checkout has something to look at without anyone having to draw first. It
 * also exercises the exact shapes the runtime writes — flat point arrays,
 * bounding boxes, sequence numbering — which makes it a useful smoke test of
 * the schema after a migration.
 *
 * Idempotent: re-running replaces the demo room rather than accumulating copies.
 */
import 'dotenv/config';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';

// Prisma 7 connects through a driver adapter rather than a URL in the schema.
// The seed runs as a standalone script outside Nest, so it builds its own.
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const DEMO_CODE = 'DEMO24';

/** Mirrors `flattenPoints` — points are stored as flat `[x, y, pressure]`. */
const flatten = (points: Array<[number, number]>): number[] =>
  points.flatMap(([x, y]) => [x, y, 0.5]);

const bounds = (points: Array<[number, number]>) => ({
  minX: Math.min(...points.map(([x]) => x)),
  minY: Math.min(...points.map(([, y]) => y)),
  maxX: Math.max(...points.map(([x]) => x)),
  maxY: Math.max(...points.map(([, y]) => y)),
});

/** Samples a parametric curve into a point list. */
const sample = (
  count: number,
  fn: (t: number) => [number, number],
): Array<[number, number]> =>
  Array.from({ length: count }, (_, i) => fn(i / (count - 1)));

async function main(): Promise<void> {
  console.log('Seeding development data…');

  // A previous seed's room is removed wholesale so re-running is safe.
  await prisma.room.deleteMany({ where: { code: DEMO_CODE } });

  const [ada, grace, alan] = await Promise.all([
    prisma.user.create({
      data: { displayName: 'Ada Lovelace', color: '#4F46E5', isAnonymous: false },
    }),
    prisma.user.create({
      data: { displayName: 'Grace Hopper', color: '#10B981', isAnonymous: false },
    }),
    prisma.user.create({
      data: { displayName: 'Alan Turing', color: '#F59E0B', isAnonymous: false },
    }),
  ]);

  const room = await prisma.room.create({
    data: {
      code: DEMO_CODE,
      name: 'Demo board',
      visibility: 'PUBLIC',
      maxParticipants: 50,
      ownerId: ada.id,
      participants: {
        create: [
          { userId: ada.id, role: 'OWNER', isActive: false },
          { userId: grace.id, role: 'EDITOR', isActive: false },
          { userId: alan.id, role: 'EDITOR', isActive: false },
        ],
      },
    },
  });

  const strokes: Array<{
    userId: string;
    tool: 'PENCIL' | 'HIGHLIGHTER' | 'ERASER';
    color: string;
    brushSize: number;
    opacity: number;
    points: Array<[number, number]>;
  }> = [
    {
      userId: ada.id,
      tool: 'PENCIL',
      color: '#4F46E5',
      brushSize: 6,
      opacity: 1,
      // A circle.
      points: sample(48, (t) => [
        400 + Math.cos(t * Math.PI * 2) * 120,
        300 + Math.sin(t * Math.PI * 2) * 120,
      ]),
    },
    {
      userId: grace.id,
      tool: 'PENCIL',
      color: '#10B981',
      brushSize: 4,
      opacity: 1,
      // A sine wave.
      points: sample(60, (t) => [600 + t * 400, 300 + Math.sin(t * Math.PI * 4) * 60]),
    },
    {
      userId: alan.id,
      tool: 'HIGHLIGHTER',
      color: '#F59E0B',
      brushSize: 24,
      opacity: 0.35,
      points: sample(2, (t) => [600 + t * 400, 300]),
    },
    {
      userId: ada.id,
      tool: 'PENCIL',
      color: '#EF4444',
      brushSize: 4,
      opacity: 1,
      points: [
        [250, 500],
        [350, 560],
        [450, 500],
        [550, 560],
        [650, 500],
      ],
    },
  ];

  let sequence = 0;

  for (const stroke of strokes) {
    sequence += 1;

    await prisma.stroke.create({
      data: {
        roomId: room.id,
        userId: stroke.userId,
        tool: stroke.tool,
        color: stroke.color,
        brushSize: stroke.brushSize,
        opacity: stroke.opacity,
        sequence,
        pointCount: stroke.points.length,
        points: flatten(stroke.points) as Prisma.InputJsonValue,
        ...bounds(stroke.points),
      },
    });
  }

  // Keep the room's counter consistent with the strokes just written, or the
  // next real stroke would collide on the @@unique([roomId, sequence]) index.
  await prisma.room.update({
    where: { id: room.id },
    data: { strokeSequence: sequence },
  });

  console.log(`✓ Seeded room ${room.code} with ${sequence} strokes and 3 users`);
  console.log(`  Open http://localhost:3000/board/${room.code}`);
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
