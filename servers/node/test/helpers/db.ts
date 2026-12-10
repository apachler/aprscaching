// SPDX-License-Identifier: AGPL-3.0-or-later
// A fresh migrated in-memory database, apart from the gateway app: a test that reads the database through one
// module needs only this, and loading the whole app for it costs seconds of CPU per test file.
import Database from "better-sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeD1 } from "../../src/d1.js";
import { migrate } from "../../src/migrate.js";

const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../db/migrations");

type FreshDb = { sqlite: Database.Database; DB: ReturnType<typeof makeD1> };

/** An in-memory SQLite with every migration applied, and the D1-shaped handle the gateway reads it through. */
export function freshDb(): FreshDb {
  const sqlite = new Database(":memory:");
  migrate(sqlite, MIGRATIONS);
  return { sqlite, DB: makeD1(sqlite) };
}

/**
 * {@link freshDb} for a test that needs many: the migrations run once, and each call opens its own in-memory copy of
 * the result, which costs a fraction of migrating again.
 */
export function freshDbs(): () => FreshDb {
  const template = freshDb().sqlite;
  const image = template.serialize();
  template.close();
  return () => {
    const sqlite = new Database(image);
    return { sqlite, DB: makeD1(sqlite) };
  };
}
