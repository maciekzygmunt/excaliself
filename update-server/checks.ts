// Counts update checks per UTC day and version. Nothing here identifies an
// instance: no ID, no IP address, no time of day.

import { DatabaseSync } from "node:sqlite"

// Stops made-up versions from filling the disk. Past this, a day's new ones
// share one row.
const MAX_VERSIONS_PER_DAY = 200

export type DayStats = { day: string; active: number; added: number }

export function openChecks(path: string) {
  const db = new DatabaseSync(path)
  // stats.ts reads while the server writes.
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS checks (
      day TEXT NOT NULL,
      version TEXT NOT NULL,
      checks INTEGER NOT NULL,
      first_checks INTEGER NOT NULL,
      PRIMARY KEY (day, version)
    ) STRICT, WITHOUT ROWID;
  `)

  const known = db.prepare("SELECT 1 FROM checks WHERE day = ? AND version = ?")
  const versions = db.prepare("SELECT count(*) AS n FROM checks WHERE day = ?")
  const add = db.prepare(`
    INSERT INTO checks VALUES (?, ?, 1, ?)
    ON CONFLICT DO UPDATE SET
      checks = checks + 1,
      first_checks = first_checks + excluded.first_checks
  `)

  return {
    record(day: string, version: string, first: boolean) {
      const full = Number(versions.get(day)?.n) >= MAX_VERSIONS_PER_DAY
      const row = full && !known.get(day, version) ? "other" : version
      add.run(day, row, first ? 1 : 0)
    },
    /** Checks per day, newest first. One check is one running instance. */
    days: (limit: number) =>
      db
        .prepare(
          `SELECT day, sum(checks) AS active, sum(first_checks) AS added
           FROM checks GROUP BY day ORDER BY day DESC LIMIT ?`,
        )
        .all(limit) as DayStats[],
    /** Checks on one day, 0 if there were none. */
    active: (day: string) =>
      Number(
        db.prepare("SELECT sum(checks) AS n FROM checks WHERE day = ?").get(day)
          ?.n,
      ),
    versions: (day: string) =>
      db
        .prepare(
          "SELECT version, checks FROM checks WHERE day = ? ORDER BY checks DESC",
        )
        .all(day) as { version: string; checks: number }[],
    /** Every instance ever counted, including ones that are gone. */
    total: () =>
      Number(db.prepare("SELECT sum(first_checks) AS n FROM checks").get()?.n),
    close: () => db.close(),
  }
}
