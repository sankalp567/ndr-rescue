import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { type Db, openDb } from '../src/db.ts';

/** Built-in database by default. With TEST_DATABASE_URL, each test file gets its own schema on a real Postgres server. */
export async function testDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return openDb();
  const schema = `t_${randomUUID().slice(0, 8)}`, c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query(`create schema ${schema}`);
  await c.end();
  return openDb({ url: `${url}?options=${encodeURIComponent(`-c search_path=${schema}`)}` });
}
