import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const MIGRATION_SQL = readFileSync(
  join(__dirname, 'migration.sql'),
  'utf8'
);

export function initDb(dbPath: string): Database.Database {
  const db = new Database(dbPath);

  // Enable WAL for better concurrency
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  // Run migration (idempotent — uses CREATE TABLE IF NOT EXISTS)
  db.exec(MIGRATION_SQL);

  return db;
}
