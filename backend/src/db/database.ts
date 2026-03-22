import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TimeEntry } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function initDb(dbPath = ':memory:'): Database.Database {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  const migrationSql = readFileSync(join(__dirname, 'migration.sql'), 'utf-8');
  db.exec(migrationSql);
  return db;
}

export function getActiveTimer(db: Database.Database): TimeEntry | undefined {
  return db
    .prepare(
      'SELECT * FROM time_entries WHERE stopped_at IS NULL AND deleted_at IS NULL LIMIT 1'
    )
    .get() as TimeEntry | undefined;
}
