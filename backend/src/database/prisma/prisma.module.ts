import { Global, Module } from '@nestjs/common';

import { PrismaService } from './prisma.service';

/**
 * Database access module.
 *
 * Global because a single `PrismaClient` instance must be shared process-wide:
 * each instance owns its own connection pool, so instantiating it per feature
 * module would multiply Postgres connections and exhaust the server.
 */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
