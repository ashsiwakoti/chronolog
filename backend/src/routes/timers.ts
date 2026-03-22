import { Router } from 'express';
import type { Database } from 'better-sqlite3';
import type { TimeEntry } from '../db/types.js';

const ERROR_NO_ACTIVE_TIMER = {
  error: 'No timer is currently running',
  code: 'TIMER_NOT_FOUND',
  details: 'There is no active timer to stop',
} as const;

export function createTimersRouter(db: Database): Router {
  const router = Router();

  // Pre-prepared statements — created once, reused across requests
  const selectActive = db.prepare<[], TimeEntry>(
    'SELECT * FROM time_entries WHERE stopped_at IS NULL AND deleted_at IS NULL LIMIT 1'
  );
  const insertEntry = db.prepare(
    'INSERT INTO time_entries (description, started_at, created_at) VALUES (?, ?, ?)'
  );
  const updateStopped = db.prepare(
    'UPDATE time_entries SET stopped_at = ? WHERE id = ? AND deleted_at IS NULL'
  );
  const selectById = db.prepare<[number], TimeEntry>(
    'SELECT * FROM time_entries WHERE id = ?'
  );
  const updateDescription = db.prepare(
    'UPDATE time_entries SET description = ? WHERE id = ? AND deleted_at IS NULL'
  );

  // Transaction functions — created once, called with .immediate() per request
  const startTxn = db.transaction((description: string | null) => {
    const now = new Date().toISOString();
    const active = selectActive.get();

    let stoppedTimer: {
      id: number;
      description: string | null;
      started_at: string;
      stopped_at: string;
      duration_seconds: number;
    } | null = null;

    if (active) {
      updateStopped.run(now, active.id);
      stoppedTimer = {
        id: active.id,
        description: active.description,
        started_at: active.started_at,
        stopped_at: now,
        duration_seconds: Math.floor(
          (new Date(now).getTime() - new Date(active.started_at).getTime()) / 1000
        ),
      };
    }

    const result = insertEntry.run(description, now, now);
    const newTimer = {
      id: Number(result.lastInsertRowid),
      description,
      started_at: now,
    };

    return { newTimer, stoppedTimer };
  });

  const stopTxn = db.transaction(() => {
    const now = new Date().toISOString();
    const active = selectActive.get();

    if (!active) return null;

    updateStopped.run(now, active.id);
    return {
      id: active.id,
      description: active.description,
      started_at: active.started_at,
      stopped_at: now,
      duration_seconds: Math.floor(
        (new Date(now).getTime() - new Date(active.started_at).getTime()) / 1000
      ),
    };
  });

  // POST /api/timers/start
  router.post('/start', (req, res) => {
    const description: string | null = req.body?.description ?? null;
    try {
      const { newTimer, stoppedTimer } = startTxn.immediate(description);
      if (stoppedTimer) {
        return res.status(201).json({ new_timer: newTimer, stopped_timer: stoppedTimer });
      }
      return res.status(201).json(newTimer);
    } catch (err) {
      console.error('[timers] POST /start error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  // POST /api/timers/stop
  router.post('/stop', (_req, res) => {
    try {
      const result = stopTxn.immediate();
      if (!result) {
        return res.status(404).json(ERROR_NO_ACTIVE_TIMER);
      }
      return res.status(200).json(result);
    } catch (err) {
      console.error('[timers] POST /stop error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  // GET /api/timers/active
  router.get('/active', (_req, res) => {
    try {
      const active = selectActive.get();
      if (!active) {
        return res.status(200).json({ active: null });
      }
      return res.status(200).json(active);
    } catch (err) {
      console.error('[timers] GET /active error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  // GET /api/timers
  router.get('/', (req, res) => {
    // --- Validate query params ---
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 20;
    const rawOffset = req.query.offset !== undefined ? Number(req.query.offset) : 0;
    const rawStatus = req.query.status !== undefined ? String(req.query.status) : 'all';
    const rawFromDate = req.query.from_date !== undefined ? String(req.query.from_date) : null;
    const rawToDate = req.query.to_date !== undefined ? String(req.query.to_date) : null;

    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) {
      return res.status(400).json({
        error: 'Invalid limit',
        code: 'VALIDATION_ERROR',
        details: 'limit must be an integer between 1 and 100',
      });
    }
    if (!Number.isInteger(rawOffset) || rawOffset < 0) {
      return res.status(400).json({
        error: 'Invalid offset',
        code: 'VALIDATION_ERROR',
        details: 'offset must be a non-negative integer',
      });
    }
    if (!['active', 'stopped', 'all'].includes(rawStatus)) {
      return res.status(400).json({
        error: 'Invalid status',
        code: 'VALIDATION_ERROR',
        details: 'status must be one of: active, stopped, all',
      });
    }
    if (rawFromDate !== null && isNaN(Date.parse(rawFromDate))) {
      return res.status(400).json({
        error: 'Invalid from_date',
        code: 'VALIDATION_ERROR',
        details: 'from_date must be a valid ISO 8601 datetime string',
      });
    }
    if (rawToDate !== null && isNaN(Date.parse(rawToDate))) {
      return res.status(400).json({
        error: 'Invalid to_date',
        code: 'VALIDATION_ERROR',
        details: 'to_date must be a valid ISO 8601 datetime string',
      });
    }

    // --- Build WHERE clauses ---
    const conditions: string[] = ['deleted_at IS NULL'];
    const params: (string | number)[] = [];

    if (rawStatus === 'active') {
      conditions.push('stopped_at IS NULL');
    } else if (rawStatus === 'stopped') {
      conditions.push('stopped_at IS NOT NULL');
    }
    if (rawFromDate !== null) {
      conditions.push('started_at >= ?');
      params.push(rawFromDate);
    }
    if (rawToDate !== null) {
      conditions.push('started_at <= ?');
      params.push(rawToDate);
    }

    const where = `WHERE ${conditions.join(' AND ')}`;

    try {
      const total = (
        db.prepare(`SELECT COUNT(*) AS count FROM time_entries ${where}`).get(...params) as { count: number }
      ).count;

      const rows = db
        .prepare(
          `SELECT id, description, started_at, stopped_at, deleted_at, created_at
           FROM time_entries ${where}
           ORDER BY started_at DESC
           LIMIT ? OFFSET ?`
        )
        .all(...params, rawLimit, rawOffset) as TimeEntry[];

      const entries = rows.map((row) => ({
        id: row.id,
        description: row.description,
        started_at: row.started_at,
        stopped_at: row.stopped_at,
        created_at: row.created_at,
        duration_seconds:
          row.stopped_at !== null
            ? Math.floor(
                (new Date(row.stopped_at).getTime() - new Date(row.started_at).getTime()) / 1000
              )
            : null,
      }));

      return res.status(200).json({
        entries,
        total,
        limit: rawLimit,
        offset: rawOffset,
      });
    } catch (err) {
      console.error('[timers] GET / error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  // PATCH /api/timers/:id
  router.patch('/:id', (req, res) => {
    const body = req.body as Record<string, unknown> | null | undefined;
    if (body == null || !('description' in body)) {
      return res.status(400).json({
        error: 'Missing required field: description',
        code: 'VALIDATION_ERROR',
        details: 'Request body must include a description field (may be null)',
      });
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(404).json({
        error: 'Timer not found',
        code: 'NOT_FOUND',
        details: `No entry with id ${req.params.id}`,
      });
    }

    // Normalize empty string to null per sentinel condition
    const rawDesc = body.description;
    const description: string | null =
      rawDesc === '' || rawDesc === null || rawDesc === undefined ? null : String(rawDesc);

    try {
      // SELECT before UPDATE to guard against soft-deleted entries
      const entry = selectById.get(id);
      if (!entry || entry.deleted_at !== null) {
        return res.status(404).json({
          error: 'Timer not found',
          code: 'NOT_FOUND',
          details: `No entry with id ${id}`,
        });
      }

      updateDescription.run(description, id);

      const updated = selectById.get(id) as TimeEntry;
      return res.status(200).json({
        id: updated.id,
        description: updated.description,
        started_at: updated.started_at,
        stopped_at: updated.stopped_at,
        duration_seconds:
          updated.stopped_at !== null
            ? Math.floor(
                (new Date(updated.stopped_at).getTime() - new Date(updated.started_at).getTime()) / 1000
              )
            : null,
        created_at: updated.created_at,
      });
    } catch (err) {
      console.error('[timers] PATCH /:id error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  return router;
}
