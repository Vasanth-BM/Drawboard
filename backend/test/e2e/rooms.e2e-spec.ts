import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '@app/app.module';
import { PrismaService } from '@app/database/prisma/prisma.service';

/**
 * Room lifecycle over HTTP, against a real database.
 *
 * Covers the parts that only a real Postgres can verify: the unique index on
 * room codes, cascade deletion inside a transaction, and the response envelope
 * produced by the global interceptor and exception filter.
 */
describe('Rooms (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let server: ReturnType<INestApplication['getHttpServer']>;

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
    );
    app.setGlobalPrefix('api/v1', {
      exclude: ['health', 'health/live', 'health/ready', 'health/metrics'],
    });

    await app.init();

    prisma = app.get(PrismaService);
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await app?.close();
  });

  // -------------------------------------------------------------------------

  describe('POST /api/v1/rooms', () => {
    it('creates a room and returns a valid join code', async () => {
      const response = await request(server)
        .post('/api/v1/rooms')
        .send({ name: 'Integration board', ownerDisplayName: 'Ada' })
        .expect(201);

      expect(response.body).toMatchObject({ success: true });
      expect(response.body.data.code).toMatch(/^[A-Z0-9]{6,8}$/);
      expect(response.body.data.name).toBe('Integration board');
      expect(response.body.data.isProtected).toBe(false);

      // The password hash must never appear in an API response.
      expect(JSON.stringify(response.body)).not.toContain('passwordHash');
    });

    it('persists the room and its owner participant', async () => {
      const { body } = await request(server)
        .post('/api/v1/rooms')
        .send({ name: 'Persisted board' })
        .expect(201);

      const room = await prisma.room.findUnique({
        where: { id: body.data.id },
        include: { participants: true },
      });

      expect(room).not.toBeNull();
      expect(room!.participants).toHaveLength(1);
      expect(room!.participants[0].role).toBe('OWNER');
      // REST membership must not fabricate live presence.
      expect(room!.participants[0].isActive).toBe(false);
    });

    it('issues unique codes across many concurrent creates', async () => {
      const responses = await Promise.all(
        Array.from({ length: 25 }, () =>
          request(server).post('/api/v1/rooms').send({ name: 'Race' }).expect(201),
        ),
      );

      const codes = responses.map((r) => r.body.data.code);
      expect(new Set(codes).size).toBe(codes.length);
    });

    it('rejects an invalid payload with field-level detail', async () => {
      const { body } = await request(server)
        .post('/api/v1/rooms')
        .send({ name: '', unexpected: true })
        .expect(400);

      expect(body.success).toBe(false);
      expect(body.code).toBe('VALIDATION_FAILED');
      expect(Array.isArray(body.details)).toBe(true);
    });

    it('marks a password-protected room without leaking the secret', async () => {
      const { body } = await request(server)
        .post('/api/v1/rooms')
        .send({ name: 'Locked', password: 'hunter2' })
        .expect(201);

      expect(body.data.isProtected).toBe(true);

      const room = await prisma.room.findUnique({ where: { id: body.data.id } });
      expect(room!.passwordHash).toMatch(/^scrypt\$/);
      expect(room!.passwordHash).not.toContain('hunter2');
    });
  });

  // -------------------------------------------------------------------------

  describe('GET /api/v1/rooms/:id', () => {
    let code: string;
    let id: string;

    beforeAll(async () => {
      const { body } = await request(server).post('/api/v1/rooms').send({ name: 'Lookup board' });
      code = body.data.code;
      id = body.data.id;
    });

    it('resolves by join code', async () => {
      const { body } = await request(server).get(`/api/v1/rooms/${code}`).expect(200);
      expect(body.data.id).toBe(id);
    });

    it('resolves by UUID', async () => {
      const { body } = await request(server).get(`/api/v1/rooms/${id}`).expect(200);
      expect(body.data.code).toBe(code);
    });

    it('resolves a lowercase, punctuated code', async () => {
      // Users retype codes from screenshots and chat messages; "ab-12cd" must
      // reach the same room as "AB12CD".
      const messy = `${code.slice(0, 2)}-${code.slice(2)}`.toLowerCase();
      const { body } = await request(server).get(`/api/v1/rooms/${messy}`).expect(200);
      expect(body.data.id).toBe(id);
    });

    it('returns a structured 404 for an unknown code', async () => {
      const { body } = await request(server).get('/api/v1/rooms/ZZZZZZ').expect(404);

      expect(body).toMatchObject({ success: false, code: 'ROOM_NOT_FOUND', statusCode: 404 });
      expect(body.requestId).toBeDefined();
    });
  });

  // -------------------------------------------------------------------------

  describe('POST /api/v1/rooms/:id/join', () => {
    let code: string;

    beforeEach(async () => {
      const { body } = await request(server).post('/api/v1/rooms').send({ name: 'Join board' });
      code = body.data.code;
    });

    it('mints an identity for a first-time joiner', async () => {
      const { body } = await request(server)
        .post(`/api/v1/rooms/${code}/join`)
        .send({ displayName: 'Grace' })
        .expect(200);

      expect(body.data.you.id).toBeDefined();
      expect(body.data.you.displayName).toBe('Grace');
      expect(body.data.you.isAnonymous).toBe(true);
    });

    it('reuses a returning identity rather than creating a duplicate', async () => {
      const first = await request(server)
        .post(`/api/v1/rooms/${code}/join`)
        .send({ displayName: 'Grace' });

      const userId = first.body.data.you.id;

      const second = await request(server)
        .post(`/api/v1/rooms/${code}/join`)
        .send({ userId, displayName: 'Grace' })
        .expect(200);

      expect(second.body.data.you.id).toBe(userId);

      // The @@unique([roomId, userId]) constraint must make rejoining a no-op.
      const participants = await prisma.roomParticipant.findMany({
        where: { userId, room: { code } },
      });
      expect(participants).toHaveLength(1);
    });

    it('rejects a wrong password', async () => {
      const { body: created } = await request(server)
        .post('/api/v1/rooms')
        .send({ name: 'Locked', password: 'hunter2' });

      const { body } = await request(server)
        .post(`/api/v1/rooms/${created.data.code}/join`)
        .send({ password: 'wrong' })
        .expect(401);

      expect(body.code).toBe('ROOM_PASSWORD_INVALID');
    });

    it('accepts the correct password', async () => {
      const { body: created } = await request(server)
        .post('/api/v1/rooms')
        .send({ name: 'Locked', password: 'hunter2' });

      await request(server)
        .post(`/api/v1/rooms/${created.data.code}/join`)
        .send({ password: 'hunter2' })
        .expect(200);
    });
  });

  // -------------------------------------------------------------------------

  describe('DELETE /api/v1/rooms/:id', () => {
    it('removes the room and every child row in one transaction', async () => {
      const { body: created } = await request(server)
        .post('/api/v1/rooms')
        .send({ name: 'Doomed board' });

      const roomId = created.data.id;
      const ownerId = created.data.ownerId;

      await prisma.stroke.create({
        data: {
          roomId,
          userId: ownerId,
          tool: 'PENCIL',
          color: '#111827',
          brushSize: 4,
          opacity: 1,
          sequence: 1,
          pointCount: 2,
          points: [0, 0, 0.5, 10, 10, 0.5],
          minX: 0,
          minY: 0,
          maxX: 10,
          maxY: 10,
        },
      });

      await request(server).delete(`/api/v1/rooms/${roomId}?userId=${ownerId}`).expect(200);

      // A half-deleted board — strokes gone, room still joinable — would be
      // worse than no deletion at all.
      expect(await prisma.room.findUnique({ where: { id: roomId } })).toBeNull();
      expect(await prisma.stroke.count({ where: { roomId } })).toBe(0);
      expect(await prisma.roomParticipant.count({ where: { roomId } })).toBe(0);
      expect(await prisma.roomSnapshot.count({ where: { roomId } })).toBe(0);
    });

    it('refuses deletion by someone who is not the owner', async () => {
      const { body: created } = await request(server)
        .post('/api/v1/rooms')
        .send({ name: 'Protected board' });

      const { body: intruder } = await request(server).post('/api/v1/users').send({});

      await request(server)
        .delete(`/api/v1/rooms/${created.data.id}?userId=${intruder.data.id}`)
        .expect(403);

      expect(await prisma.room.findUnique({ where: { id: created.data.id } })).not.toBeNull();
    });
  });

  // -------------------------------------------------------------------------

  describe('GET /health', () => {
    it('reports the database as up, outside the response envelope', async () => {
      const { body } = await request(server).get('/health').expect(200);

      // Orchestrators expect Terminus' native shape, not { success, data }.
      expect(body.status).toBe('ok');
      expect(body.info.database.status).toBe('up');
      expect(body).not.toHaveProperty('success');
    });

    it('answers liveness without touching a dependency', async () => {
      const { body } = await request(server).get('/health/live').expect(200);
      expect(body.status).toBe('ok');
      expect(typeof body.uptimeSeconds).toBe('number');
    });
  });
});
