import { initDb } from './db/database.js';
import { createApp } from './app.js';

const DB_PATH = process.env.DB_PATH ?? 'chronolog.db';
const PORT = Number(process.env.PORT ?? 3000);

const db = initDb(DB_PATH);
const app = createApp(db);

app.listen(PORT, () => {
  console.log(`chronolog backend listening on port ${PORT}`);
});
