/**
 * Integration test environment.
 *
 * These suites talk to a real PostgreSQL instance — that is the point, since
 * the things most worth testing here (transactions, unique indexes, atomic
 * increments, cascade deletes) have no meaningful mock.
 *
 * Overrides are applied before the application module is loaded so that
 * configuration validation sees test values rather than a developer's `.env`.
 */
process.env.NODE_ENV = 'test';

// Silence Winston and disable the schedulers: a cron job firing mid-suite would
// delete the very rooms a test is asserting on.
process.env.LOG_LEVEL = 'error';
process.env.LOG_TO_FILE = 'false';

// Never let an integration run reach a real Redis; the in-memory adapter is
// correct for a single test process.
process.env.REDIS_URL = '';

process.env.JWT_SECRET = 'integration-test-secret-value-at-least-32-chars';
process.env.ROOM_EXPIRATION_MINUTES = '30';
process.env.SNAPSHOT_MIN_STROKES = '2';

// A fast, deterministic ceiling so limit behaviour is testable without writing
// twenty thousand rows.
process.env.MAX_STROKES_PER_ROOM = process.env.MAX_STROKES_PER_ROOM ?? '20000';

jest.setTimeout(30_000);
