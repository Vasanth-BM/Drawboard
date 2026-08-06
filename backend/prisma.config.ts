import 'dotenv/config';

import { defineConfig } from 'prisma/config';

/**
 * Prisma CLI configuration.
 *
 * Prisma 7 moved the connection URL out of `schema.prisma` and into this file.
 * Two consequences worth knowing:
 *
 *  * The schema no longer contains anything environment-specific, so it is safe
 *    to commit and read as pure structure.
 *  * This file configures the **CLI only** (migrate, db push, studio, seed).
 *    The running application gets its connection through a driver adapter in
 *    `PrismaService`, which is why `DATABASE_URL` still has to be present at
 *    runtime as well.
 *
 * `dotenv/config` is imported explicitly because Prisma 7 no longer loads `.env`
 * automatically — without it, `process.env.DATABASE_URL` would be undefined for
 * every CLI command.
 */
const isGenerate = process.argv.includes('generate');
let databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  if (isGenerate) {
    databaseUrl = 'postgresql://placeholder:placeholder@localhost:5432/placeholder';
  } else {
    throw new Error(
      'DATABASE_URL is not set.\n' +
        'Locally: copy backend/.env.example to backend/.env.\n' +
        'Deployed: set it in your platform dashboard (Render/Railway/Fly).',
    );
  }
}

/**
 * Guard against shipping a development connection string.
 *
 * Inside a container, `localhost` is the container itself — there is no
 * database there. Left unchecked this surfaces as Prisma's `P1001: Can't reach
 * database server`, which reads like a networking fault and sends people
 * hunting through firewall rules. Failing here names the actual mistake.
 *
 * Deliberately scoped to production so Docker Compose, where the host really is
 * a sibling container, and local development are both unaffected.
 */
if (!isGenerate && process.env.NODE_ENV === 'production' && /(?:localhost|127\.0\.0\.1)/.test(databaseUrl)) {
  throw new Error(
    `DATABASE_URL points at localhost but NODE_ENV=production.\n` +
      `A deployed container cannot reach your machine's database.\n` +
      `Use the platform's internal connection string instead — on Render that is\n` +
      `the "Internal Database URL" of the managed Postgres instance.`,
  );
}

export default defineConfig({
  schema: 'prisma/schema.prisma',

  migrations: {
    path: 'prisma/migrations',
    // `npx prisma db seed` / `migrate reset` run this.
    seed: 'ts-node prisma/seed.ts',
  },

  datasource: {
    url: databaseUrl,
  },
});
