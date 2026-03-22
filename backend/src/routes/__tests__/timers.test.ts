import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { createApp } from '../../app.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationSql = readFileSync(join(__dirname, '../../db/migration.sql'), 'utf-8');

function createTestDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(migrationSql);
  return db;
}

interface TestContext {
  db: Database.Database;
  server: Server;
  baseUrl: string;
}

async function setupTest(): Promise<TestContext> {
  const db = createTestDb();
  const app = createApp(db);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { db, server, baseUrl: `http://127.0.0.1:${port}` };
}

async function teardownTest(ctx: TestContext): Promise<void> {
  await new Promise<void>((resolve, reject) =>
    ctx.server.close((err) => (err ? reject(err) : resolve()))
  );
  ctx.db.close();
}

describe('POST /api/timers/start', () => {
  let ctx: TestContext;

  beforeEach(async () => { ctx = await setupTest(); });
  afterEach(async () => { await teardownTest(ctx); });

  it('C-001: returns 201 with {id, description, started_at} when no timer is running', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/timers/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'Writing tests' }),
    });
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(201);
    expect(typeof body.id).toBe('number');
    expect(body.description).toBe('Writing tests');
    expect(typeof body.started_at).toBe('string');
    // Must NOT be wrapped in new_timer when no auto-stop occurred
    expect(body.new_timer).toBeUndefined();
    expect(body.stopped_timer).toBeUndefined();
  });

  it('C-001: accepts request with no description (description is null)', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/timers/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(201);
    expect(body.description).toBeNull();
    expect(typeof body.id).toBe('number');
  });

  it('C-002: auto-stops running timer and returns 201 with {new_timer, stopped_timer}', async () => {
    // Start first timer
    const first = await fetch(`${ctx.baseUrl}/api/timers/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'First task' }),
    });
    const firstBody = await first.json() as Record<string, unknown>;
    expect(first.status).toBe(201);

    // Start second timer — should auto-stop the first
    const res = await fetch(`${ctx.baseUrl}/api/timers/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'Second task' }),
    });
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(201);
    expect(body.new_timer).toBeDefined();
    expect(body.stopped_timer).toBeDefined();

    const newTimer = body.new_timer as Record<string, unknown>;
    expect(typeof newTimer.id).toBe('number');
    expect(newTimer.description).toBe('Second task');
    expect(typeof newTimer.started_at).toBe('string');

    const stoppedTimer = body.stopped_timer as Record<string, unknown>;
    expect(stoppedTimer.id).toBe(firstBody.id);
    expect(stoppedTimer.description).toBe('First task');
    expect(typeof stoppedTimer.started_at).toBe('string');
    expect(typeof stoppedTimer.stopped_at).toBe('string');
    expect(typeof stoppedTimer.duration_seconds).toBe('number');
  });
});

describe('POST /api/timers/stop', () => {
  let ctx: TestContext;

  beforeEach(async () => { ctx = await setupTest(); });
  afterEach(async () => { await teardownTest(ctx); });

  it('C-003: returns 200 with full timer object when a timer is running', async () => {
    // Start a timer first
    await fetch(`${ctx.baseUrl}/api/timers/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'Task to stop' }),
    });

    const res = await fetch(`${ctx.baseUrl}/api/timers/stop`, { method: 'POST' });
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(typeof body.id).toBe('number');
    expect(body.description).toBe('Task to stop');
    expect(typeof body.started_at).toBe('string');
    expect(typeof body.stopped_at).toBe('string');
    expect(typeof body.duration_seconds).toBe('number');
  });

  it('C-004: returns 404 with {error, code, details} when no timer is running', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/timers/stop`, { method: 'POST' });
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(404);
    expect(typeof body.error).toBe('string');
    expect(typeof body.code).toBe('string');
    expect(typeof body.details).toBe('string');
  });
});

describe('GET /api/timers/active', () => {
  let ctx: TestContext;

  beforeEach(async () => { ctx = await setupTest(); });
  afterEach(async () => { await teardownTest(ctx); });

  it('C-005: returns {active: null} when no timer is running', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/timers/active`);
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body).toEqual({ active: null });
  });

  it('C-005: returns the running timer object when a timer is running', async () => {
    await fetch(`${ctx.baseUrl}/api/timers/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'Active task' }),
    });

    const res = await fetch(`${ctx.baseUrl}/api/timers/active`);
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(typeof body.id).toBe('number');
    expect(body.description).toBe('Active task');
    expect(typeof body.started_at).toBe('string');
    expect(body.stopped_at).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Helper: seed entries directly into in-memory db
// ---------------------------------------------------------------------------
function seedEntry(
  db: import('better-sqlite3').Database,
  opts: {
    description?: string | null;
    started_at: string;
    stopped_at?: string | null;
    deleted_at?: string | null;
  }
): number {
  const now = new Date().toISOString();
  const result = db
    .prepare(
      'INSERT INTO time_entries (description, started_at, stopped_at, deleted_at, created_at) VALUES (?, ?, ?, ?, ?)'
    )
    .run(
      opts.description ?? null,
      opts.started_at,
      opts.stopped_at ?? null,
      opts.deleted_at ?? null,
      now
    );
  return Number(result.lastInsertRowid);
}

describe('GET /api/timers', () => {
  let ctx: TestContext;

  beforeEach(async () => { ctx = await setupTest(); });
  afterEach(async () => { await teardownTest(ctx); });

  it('C-006: returns 200 with {entries, total, limit, offset} shape on empty db', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/timers`);
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(Array.isArray(body.entries)).toBe(true);
    expect(body.entries).toHaveLength(0);
    expect(body.total).toBe(0);
    expect(body.limit).toBe(20);
    expect(body.offset).toBe(0);
  });

  it('C-006: returns entries sorted by started_at DESC (newest first)', async () => {
    seedEntry(ctx.db, { started_at: '2026-03-01T10:00:00Z', stopped_at: '2026-03-01T11:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-03-03T10:00:00Z', stopped_at: '2026-03-03T11:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-03-02T10:00:00Z', stopped_at: '2026-03-02T11:00:00Z' });

    const res = await fetch(`${ctx.baseUrl}/api/timers`);
    const body = await res.json() as { entries: Record<string, unknown>[]; total: number };

    expect(res.status).toBe(200);
    expect(body.total).toBe(3);
    expect(body.entries[0].started_at).toBe('2026-03-03T10:00:00Z');
    expect(body.entries[1].started_at).toBe('2026-03-02T10:00:00Z');
    expect(body.entries[2].started_at).toBe('2026-03-01T10:00:00Z');
  });

  it('C-007: pagination — limit=2&offset=0 returns first 2, limit=2&offset=2 returns next 1', async () => {
    seedEntry(ctx.db, { started_at: '2026-03-01T10:00:00Z', stopped_at: '2026-03-01T11:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-03-02T10:00:00Z', stopped_at: '2026-03-02T11:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-03-03T10:00:00Z', stopped_at: '2026-03-03T11:00:00Z' });

    const page1 = await (await fetch(`${ctx.baseUrl}/api/timers?limit=2&offset=0`)).json() as {
      entries: Record<string, unknown>[]; total: number; limit: number; offset: number;
    };
    expect(page1.entries).toHaveLength(2);
    expect(page1.total).toBe(3);
    expect(page1.limit).toBe(2);
    expect(page1.offset).toBe(0);

    const page2 = await (await fetch(`${ctx.baseUrl}/api/timers?limit=2&offset=2`)).json() as {
      entries: Record<string, unknown>[]; total: number;
    };
    expect(page2.entries).toHaveLength(1);
    expect(page2.total).toBe(3);
  });

  it('C-008: status=active returns only entries where stopped_at IS NULL', async () => {
    seedEntry(ctx.db, { started_at: '2026-03-01T10:00:00Z', stopped_at: '2026-03-01T11:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-03-02T10:00:00Z', stopped_at: null });

    const res = await fetch(`${ctx.baseUrl}/api/timers?status=active`);
    const body = await res.json() as { entries: Record<string, unknown>[]; total: number };

    expect(res.status).toBe(200);
    expect(body.total).toBe(1);
    expect(body.entries).toHaveLength(1);
    expect(body.entries[0].stopped_at).toBeNull();
  });

  it('C-008: status=stopped returns only entries where stopped_at IS NOT NULL', async () => {
    seedEntry(ctx.db, { started_at: '2026-03-01T10:00:00Z', stopped_at: '2026-03-01T11:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-03-02T10:00:00Z', stopped_at: null });

    const res = await fetch(`${ctx.baseUrl}/api/timers?status=stopped`);
    const body = await res.json() as { entries: Record<string, unknown>[]; total: number };

    expect(res.status).toBe(200);
    expect(body.total).toBe(1);
    expect(body.entries).toHaveLength(1);
    expect(typeof body.entries[0].stopped_at).toBe('string');
  });

  it('C-008: status=all returns all non-deleted entries (default)', async () => {
    seedEntry(ctx.db, { started_at: '2026-03-01T10:00:00Z', stopped_at: '2026-03-01T11:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-03-02T10:00:00Z', stopped_at: null });
    seedEntry(ctx.db, { started_at: '2026-03-03T10:00:00Z', stopped_at: null, deleted_at: '2026-03-03T12:00:00Z' });

    const res = await fetch(`${ctx.baseUrl}/api/timers?status=all`);
    const body = await res.json() as { entries: Record<string, unknown>[]; total: number };

    expect(res.status).toBe(200);
    expect(body.total).toBe(2); // deleted one excluded
  });

  it('C-009: from_date filters entries started on or after that date', async () => {
    seedEntry(ctx.db, { started_at: '2026-02-28T10:00:00Z', stopped_at: '2026-02-28T11:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-03-01T00:00:00Z', stopped_at: '2026-03-01T01:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-03-15T10:00:00Z', stopped_at: '2026-03-15T11:00:00Z' });

    const res = await fetch(`${ctx.baseUrl}/api/timers?from_date=2026-03-01T00:00:00Z`);
    const body = await res.json() as { entries: Record<string, unknown>[]; total: number };

    expect(res.status).toBe(200);
    expect(body.total).toBe(2);
    for (const entry of body.entries) {
      expect(new Date(entry.started_at as string).getTime()).toBeGreaterThanOrEqual(
        new Date('2026-03-01T00:00:00Z').getTime()
      );
    }
  });

  it('C-009: to_date filters entries started on or before that date', async () => {
    seedEntry(ctx.db, { started_at: '2026-03-01T10:00:00Z', stopped_at: '2026-03-01T11:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-03-31T23:59:59Z', stopped_at: '2026-04-01T00:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-04-01T10:00:00Z', stopped_at: '2026-04-01T11:00:00Z' });

    const res = await fetch(`${ctx.baseUrl}/api/timers?to_date=2026-03-31T23:59:59Z`);
    const body = await res.json() as { entries: Record<string, unknown>[]; total: number };

    expect(res.status).toBe(200);
    expect(body.total).toBe(2);
  });

  it('C-010: soft-deleted entries are never returned', async () => {
    seedEntry(ctx.db, { started_at: '2026-03-01T10:00:00Z', stopped_at: '2026-03-01T11:00:00Z', deleted_at: '2026-03-01T12:00:00Z' });
    seedEntry(ctx.db, { started_at: '2026-03-02T10:00:00Z', stopped_at: '2026-03-02T11:00:00Z' });

    const res = await fetch(`${ctx.baseUrl}/api/timers`);
    const body = await res.json() as { entries: Record<string, unknown>[]; total: number };

    expect(res.status).toBe(200);
    expect(body.total).toBe(1);
    expect(body.entries).toHaveLength(1);
  });

  it('C-011: duration_seconds is computed for stopped entries, null for active', async () => {
    seedEntry(ctx.db, { started_at: '2026-03-01T10:00:00Z', stopped_at: '2026-03-01T11:00:00Z' }); // 3600s
    seedEntry(ctx.db, { started_at: '2026-03-02T10:00:00Z', stopped_at: null });

    const res = await fetch(`${ctx.baseUrl}/api/timers`);
    const body = await res.json() as { entries: Record<string, unknown>[] };

    // Newest first: active entry is index 0, stopped is index 1
    expect(body.entries[0].duration_seconds).toBeNull();
    expect(body.entries[1].duration_seconds).toBe(3600);
  });

  it('C-012: 400 if limit > 100', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/timers?limit=101`);
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(400);
    expect(typeof body.error).toBe('string');
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(typeof body.details).toBe('string');
  });

  it('C-012: 400 if limit < 1', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/timers?limit=0`);
    expect(res.status).toBe(400);
  });

  it('C-013: 400 if offset is negative', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/timers?offset=-1`);
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(400);
    expect(body.code).toBe('VALIDATION_ERROR');
  });

  it('C-014: defaults to limit=20, offset=0 when not provided', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/timers`);
    const body = await res.json() as { limit: number; offset: number };

    expect(res.status).toBe(200);
    expect(body.limit).toBe(20);
    expect(body.offset).toBe(0);
  });
});

describe('PATCH /api/timers/:id', () => {
  let ctx: TestContext;

  beforeEach(async () => { ctx = await setupTest(); });
  afterEach(async () => { await teardownTest(ctx); });

  it('F-003-C-001: returns 200 with updated entry shape including created_at', async () => {
    const id = seedEntry(ctx.db, { started_at: '2026-03-01T10:00:00Z', stopped_at: '2026-03-01T11:00:00Z' });

    const res = await fetch(`${ctx.baseUrl}/api/timers/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'Updated description' }),
    });
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body.id).toBe(id);
    expect(body.description).toBe('Updated description');
    expect(typeof body.started_at).toBe('string');
    expect(typeof body.stopped_at).toBe('string');
    expect(body.duration_seconds).toBe(3600);
    expect(typeof body.created_at).toBe('string');
  });

  it('F-003-C-002: returns 400 with VALIDATION_ERROR when body has no description field', async () => {
    const id = seedEntry(ctx.db, { started_at: '2026-03-01T10:00:00Z' });

    const res = await fetch(`${ctx.baseUrl}/api/timers/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(400);
    expect(typeof body.error).toBe('string');
    expect(body.code).toBe('VALIDATION_ERROR');
  });

  it('F-003-C-003: returns 404 with NOT_FOUND for non-existent id', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/timers/99999`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'hello' }),
    });
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(404);
    expect(body.code).toBe('NOT_FOUND');
  });

  it('F-003-C-004: returns 404 for soft-deleted entry', async () => {
    const id = seedEntry(ctx.db, {
      started_at: '2026-03-01T10:00:00Z',
      stopped_at: '2026-03-01T11:00:00Z',
      deleted_at: '2026-03-01T12:00:00Z',
    });

    const res = await fetch(`${ctx.baseUrl}/api/timers/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'should fail' }),
    });

    expect(res.status).toBe(404);
  });

  it('F-003-C-005: description=null clears the description to null', async () => {
    const id = seedEntry(ctx.db, {
      description: 'original',
      started_at: '2026-03-01T10:00:00Z',
      stopped_at: '2026-03-01T11:00:00Z',
    });

    const res = await fetch(`${ctx.baseUrl}/api/timers/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: null }),
    });
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body.description).toBeNull();
  });
});
