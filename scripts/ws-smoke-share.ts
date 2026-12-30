import { randomBytes, randomUUID } from "node:crypto"

/** What both a pg client and PGlite offer. */
type Queryable = {
  query(sql: string, params: unknown[]): Promise<{ rows: unknown[] }>
}

// Not blank, so the flush check can see appState survive.
const SCENE = JSON.stringify({
  elements: [],
  appState: { viewBackgroundColor: "#fafafa" },
})

/**
 * Creates a drawing with a guest link for one smoke run. Its space has no row
 * in `spaces`, so it needs no owner and no member or admin sees it in a list.
 * One statement with no upsert: it adds both rows, or changes nothing.
 */
export async function createDisposableShare(db: Queryable) {
  const drawingId = randomUUID()
  const token = randomBytes(32).toString("hex")
  await db.query(
    `with drawing as (
       insert into drawings (id, name, data, space, "createdAt", "updatedAt")
       values ($1, 'ws smoke test', $2, $3, now(), now())
       returning id
     )
     insert into shares (id, token, "drawingId", audience, permission, "createdAt")
     select $4, $5, id, 'anyone', 'edit', now() from drawing`,
    [drawingId, SCENE, `ws-smoke-${drawingId}`, randomUUID(), token],
  )
  return { drawingId, token }
}

/** The share goes with its drawing. */
export async function deleteDisposableShare(db: Queryable, drawingId: string) {
  await db.query(`delete from drawings where id = $1`, [drawingId])
}
