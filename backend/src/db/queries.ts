import type { Database } from 'better-sqlite3';
import type { TimeEntry, TimerEntry, TimerListParams, TimerListResponse } from './types.js';

export function getActiveTimer(db: Database): TimeEntry | null {
  const row = db
    .prepare(
      `SELECT id, description, started_at, stopped_at, deleted_at, created_at
       FROM time_entries
       WHERE stopped_at IS NULL
         AND deleted_at IS NULL
       LIMIT 1`
    )
    .get() as TimeEntry | undefined;

  return row ?? null;
}

function buildWhereClause(params: TimerListParams): { where: string; bindValues: unknown[] } {
  const conditions: string[] = ['deleted_at IS NULL'];
  const bindValues: unknown[] = [];

  if (params.status === 'active') {
    conditions.push('stopped_at IS NULL');
  } else if (params.status === 'stopped') {
    conditions.push('stopped_at IS NOT NULL');
  }

  if (params.from_date !== undefined) {
    conditions.push('started_at >= ?');
    bindValues.push(params.from_date);
  }

  if (params.to_date !== undefined) {
    conditions.push('started_at <= ?');
    bindValues.push(params.to_date);
  }

  return { where: conditions.join(' AND '), bindValues };
}

export function validateTimerListParams(raw: {
  limit?: unknown;
  offset?: unknown;
  status?: unknown;
  from_date?: unknown;
  to_date?: unknown;
}): TimerListParams {
  const limit = raw.limit === undefined ? 20 : Number(raw.limit);
  const offset = raw.offset === undefined ? 0 : Number(raw.offset);
  const status = raw.status === undefined ? 'all' : String(raw.status);

  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('limit must be an integer between 1 and 100');
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new Error('offset must be a non-negative integer');
  }
  if (!['active', 'stopped', 'all'].includes(status)) {
    throw new Error('status must be active, stopped, or all');
  }

  const params: TimerListParams = { limit, offset, status };
  if (raw.from_date !== undefined) params.from_date = String(raw.from_date);
  if (raw.to_date !== undefined) params.to_date = String(raw.to_date);
  return params;
}

export function listTimers(db: Database, params: TimerListParams): TimerEntry[] {
  const { where, bindValues } = buildWhereClause(params);
  const sql = `
    SELECT
      id, description, started_at, stopped_at, deleted_at, created_at,
      CASE WHEN stopped_at IS NOT NULL
        THEN CAST((julianday(stopped_at) - julianday(started_at)) * 86400 AS INTEGER)
        ELSE NULL
      END AS duration_seconds
    FROM time_entries
    WHERE ${where}
    ORDER BY started_at DESC
    LIMIT ? OFFSET ?
  `;
  return db.prepare(sql).all([...bindValues, params.limit, params.offset]) as TimerEntry[];
}

export function countTimers(db: Database, params: TimerListParams): number {
  const { where, bindValues } = buildWhereClause(params);
  const sql = `SELECT COUNT(*) as count FROM time_entries WHERE ${where}`;
  const row = db.prepare(sql).get(bindValues) as { count: number };
  return row.count;
}
