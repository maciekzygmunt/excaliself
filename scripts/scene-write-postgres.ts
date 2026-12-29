// Run from the repository root with pnpm exec tsx scripts/scene-write-postgres.ts.
// Requires initdb and pg_ctl. Only the private socket of a new cluster is used.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { Client } from "pg"
import type { Db } from "@/db"
import * as schema from "@/db/schema"
import { saveRoomFile } from "@/features/collab/room-file-store"
import { sceneRevision } from "@/features/drawings/scene-revision"
import { writeDrawingScene } from "@/features/drawings/scene-write"
import { createShareLink } from "@/features/shares/store"

const owner = "owner"
const save = (db: Db, id: string, ids: string[], uploads = ids) =>
  writeDrawingScene(
    db,
    owner,
    {
      id,
      data: JSON.stringify({
        elements: ids.map((fileId) => ({ type: "image", fileId })),
      }),
      files: uploads.map((fileId) => ({
        fileId,
        dataUrl: "data:image/png;base64,QUJDRA==",
      })),
    },
    1024,
  )

async function check(first: Client, second: Client) {
  const a = drizzle(first, { schema })
  const commands: string[] = []
  const b = drizzle(second, {
    schema,
    logger: { logQuery: (query) => commands.push(query.split(" ")[0]) },
  })
  await migrate(a, { migrationsFolder: "./drizzle" })
  await a.insert(schema.users).values([
    { id: owner, email: "a@example.org", name: owner, role: "admin" },
    { id: "other", email: "b@example.org", name: "Other" },
  ])
  await a.insert(schema.drawings).values(
    ["solo", "upload", "share", "shared", "team", "offline", "lost"].map(
      (id) => ({
        id,
        name: id,
        space: id === "team" ? schema.TEAM_SPACE : schema.PRIVATE_SPACE,
        createdBy: owner,
      }),
    ),
  )
  const {
    rows: [{ pid }],
  } = await second.query("select pg_backend_pid() as pid")
  // The writer must request a fresh statement snapshot even on a server
  // configured with a stricter default.
  await second.query("set default_transaction_isolation = 'repeatable read'")
  assert.equal((await save(b, "solo", [])).status, "saved")
  assert.deepEqual(commands, ["begin", "select", "with", "commit"])

  // The competing save must have started its statement before we commit.
  // PGlite's single connection cannot exercise this snapshot boundary.
  async function race(
    hold: (tx: Db) => Promise<unknown>,
    run: () => ReturnType<typeof save>,
  ) {
    let pending!: ReturnType<typeof save>
    await a.transaction(async (tx) => {
      await hold(tx)
      pending = run()
      // Observe errors while polling, including a failure before the lock.
      let done = false
      const finish = () => {
        done = true
      }
      pending.then(finish, finish)
      const deadline = Date.now() + 5000
      while (Date.now() < deadline) {
        const { rows } = await first.query(
          "select pg_backend_pid() = any(pg_blocking_pids($1)) as blocked",
          [pid],
        )
        if (rows[0].blocked) return
        if (done) {
          await pending
          assert.fail("Save did not wait")
        }
        await delay(5)
      }
      assert.fail("No lock wait observed")
    })
    return pending
  }

  // An existing Room should refuse solo saves without waiting on its writer.
  await createShareLink(a, owner, "shared", "anyone", "edit")
  await second.query("set lock_timeout = '500ms'")
  for (const id of ["shared", "team"]) {
    await a.transaction(async () => {
      await first.query("select id from drawings where id = $1 for update", [
        id,
      ])
      assert.deepEqual(await save(b, id, ["late"]), { status: "shared" })
    })
  }
  await second.query("reset lock_timeout")

  const result = await race(
    (tx) => save(tx, "solo", ["old", "both"]),
    () => save(b, "solo", ["both", "new"]),
  )
  assert.equal(result.status, "saved")
  assert.deepEqual(result.missingFileIds, [])
  const { rows } = await first.query(
    'select "fileId" from drawing_files where "drawingId" = $1 order by "fileId"',
    ["solo"],
  )
  assert.deepEqual(rows, [{ fileId: "both" }, { fileId: "new" }])

  commands.length = 0
  assert.equal((await save(b, "solo", ["both", "new"], [])).status, "saved")
  assert.deepEqual(commands, ["begin", "select", "with", "commit"])

  const upload = await race(
    (tx) =>
      saveRoomFile(tx, "upload", {
        fileId: "pending",
        mimeType: "image/png",
        bytes: Buffer.from("ok"),
      }),
    () => save(b, "upload", ["pending"], []),
  )
  assert.equal(upload.status, "saved")
  assert.deepEqual(upload.missingFileIds, [])

  const refusal = await race(
    (tx) => createShareLink(tx, owner, "share", "anyone", "edit"),
    () => save(b, "share", ["late"]),
  )
  assert.deepEqual(refusal, { status: "shared" })
  const unchanged = await first.query(
    'select data, "fileId" from drawings d left join drawing_files f on f."drawingId" = d.id where d.id = $1',
    ["share"],
  )
  assert.deepEqual(unchanged.rows, [{ data: "{}", fileId: null }])

  // An owner who lost access while waiting must not learn the Room status.
  await assert.rejects(
    race(
      () =>
        first.query('update drawings set "createdBy" = $2 where id = $1', [
          "lost",
          "other",
        ]),
      () => save(b, "lost", ["late"]),
    ),
    /Drawing not found/,
  )

  const baseRevision = await sceneRevision("{}")
  const offline = await race(
    (tx) => save(tx, "offline", ["latest"]),
    () =>
      writeDrawingScene(
        b,
        owner,
        {
          id: "offline",
          baseRevision,
          data: '{"elements":[]}',
          files: [],
        },
        1024,
      ),
  )
  assert.deepEqual(offline, { status: "conflict" })
  const kept = await first.query(
    'select "fileId" from drawing_files where "drawingId" = $1',
    ["offline"],
  )
  assert.deepEqual(kept.rows, [{ fileId: "latest" }])
}

const host = mkdtempSync("/tmp/scene-write-")
const data = `${host}/data`
const connection = {
  host,
  user: "tester",
  database: "postgres",
  port: 5432,
  statement_timeout: 10000,
}
const first = new Client(connection)
const second = new Client(connection)
let started = false
try {
  execFileSync("initdb", [
    "-D",
    data,
    "-U",
    connection.user,
    "-A",
    "trust",
    "--no-locale",
    "-E",
    "UTF8",
    "--no-sync",
  ])
  execFileSync("pg_ctl", [
    "-D",
    data,
    "-l",
    `${host}/log`,
    "-o",
    `-h '' -k ${host} -p ${connection.port} -c max_parallel_workers=0`,
    "-w",
    "start",
  ])
  started = true
  await Promise.all([first.connect(), second.connect()])
  await check(first, second)
  console.log(
    "Solo save query count, Room refusals and concurrent writes passed",
  )
} finally {
  await Promise.allSettled([first.end(), second.end()])
  if (started)
    execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"])
  rmSync(host, { recursive: true, force: true })
}
