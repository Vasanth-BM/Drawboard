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
export default defineConfig({
  schema: 'prisma/schema.prisma',

  migrations: {
    path: 'prisma/migrations',
    // `npx prisma db seed` / `migrate reset` run this.
    seed: 'ts-node prisma/seed.ts',
  },

  datasource: {
    url: process.env.DATABASE_URL as string,
  },
});
