import express from 'express';
import type { Database } from 'better-sqlite3';
import { createTimersRouter } from './routes/timers.js';

export function createApp(db: Database) {
  const app = express();
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use('/api/timers', createTimersRouter(db));

  return app;
}
