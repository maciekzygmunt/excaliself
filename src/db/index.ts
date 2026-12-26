import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core"
import { Client, Pool } from "pg"

import { env } from "@/env"
import { startUpdateCheckJob } from "@/features/instance/update-check"
import { startOAuthCleanupJob } from "@/features/oauth/cleanup"
import { purgeExpiredTrash, startTrashPurgeJob } from "@/features/trash/purge"
import { processSingleton } from "@/lib/process-singleton"
import packageJson from "../../package.json"
import * as schema from "./schema.ts"

// node-postgres in production, PGlite in preview. Both run the same SQL, so
// callers only see the driver-agnostic base class.
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>

async function connectPostgres(): Promise<Db> {
  // env.ts already requires it outside preview.
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not set")
  const connection = {
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 5_000,
  }

  // Not from the pool: a statement timeout would stop a long migration.
  const migrator = new Client(connection)
  // Shows a migration's RAISE WARNING (e.g. images 0009 deletes) in the app log.
  migrator.on("notice", (notice) => {
    if (notice.severity === "WARNING") console.warn(notice.message)
  })
  try {
    await migrator.connect()
    // The role or DATABASE_URL can set one too.
    await migrator.query("SET statement_timeout = 0")
    await migrate(drizzle(migrator), { migrationsFolder: "./drizzle" })
    await migrator.end()
    console.log("Database migrations applied")
  } catch (err) {
    console.error("Database migration failed", err)
    process.exit(1)
  }

  const pool = new Pool({
    ...connection,
    max: 25,
    idleTimeoutMillis: 30_000,
    statement_timeout: 30_000,
    // Idle connections must not delay shutdown.
    allowExitOnIdle: true,
  })
  // Without a listener, an idle connection Postgres closes throws uncaught.
  // Only the message: pg attaches the whole client to the error.
  pool.on("error", (err) =>
    console.error(`[db] idle connection failed: ${err.message}`),
  )
  return drizzle(pool, { schema })
}

// PR code can read process.env, and Coolify copies production values into
// previews. Only a warning: the local SSO test runs preview mode with secrets.
function warnAboutPreviewSecrets() {
  const secrets = (
    [
      "GOOGLE_CLIENT_SECRET",
      "MICROSOFT_CLIENT_SECRET",
      "OIDC_CLIENT_SECRET",
    ] as const
  ).filter((name) => env[name])
  if (secrets.length === 0) return
  console.warn(
    `[preview] ${secrets.join(", ")} set. The code of a PR can read them. Clear them in the preview environment (docs/pr-previews.md).`,
  )
}

async function connect() {
  if (env.PREVIEW_MODE) warnAboutPreviewSecrets()
  // Preview never touches DATABASE_URL: Coolify may hand it the production
  // one, and a PR's migrations must not reach production. Imported on
  // demand, so production never loads PGlite.
  const db = env.PREVIEW_MODE
    ? await (await import("./preview.ts")).createPreviewDb()
    : await connectPostgres()

  // First background job: 30-day trash auto-purge. Runs once now (catching
  // anything that went purge-overdue while the server was down) and then
  // hourly, with no external cron.
  startTrashPurgeJob(() => purgeExpiredTrash(db))
  startOAuthCleanupJob(db)
  // Previews and development servers are not instances to count.
  if (
    env.UPDATE_CHECK &&
    !env.PREVIEW_MODE &&
    process.env.NODE_ENV === "production"
  )
    startUpdateCheckJob(db, {
      url: env.UPDATE_CHECK_URL,
      version: packageJson.version,
    })
  return db
}

// Both bundles include this module, and each loads on its first request. One
// promise per process means one pool (or one PGlite), one migration run, and
// one of each cleanup job; a bundle that loads mid-migration waits for it.
export const db = await processSingleton("db", connect)
