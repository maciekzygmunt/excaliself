// Asks once a day whether a newer release exists. The request carries only this
// version, and the update server counts requests to know how many instances run.
// What is sent, and the off switch: landing/src/content/docs/environment.md.

import { setInterval } from "node:timers"
import { z } from "zod"
import type { Db } from "@/db"
import { updateCheck, users } from "@/db/schema"

const HOUR_MS = 60 * 60_000

const replySchema = z.object({
  latest: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .nullable(),
})

type Options = { url: string; version: string }

/**
 * Sends today's check, unless it was already sent (UTC days, so each instance
 * counts once a day however often it restarts). Nothing is sent before the
 * first account exists: an instance nobody set up is not in use.
 */
export async function checkForUpdate(
  db: Db,
  { url, version }: Options,
  now = new Date(),
) {
  const today = now.toISOString().slice(0, 10)
  const [last] = await db.select().from(updateCheck)
  if (last?.checkedOn === today) return
  if (!last) {
    const [user] = await db.select({ id: users.id }).from(users).limit(1)
    if (!user) return
  }

  const request = new URL(url)
  request.searchParams.set("version", version)
  if (!last) request.searchParams.set("first", "1")
  const response = await fetch(request, {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error(`the server answered ${response.status}`)
  const { latest } = replySchema.parse(await response.json())

  // The server may not know the latest release yet; keep the one we had.
  const row = { checkedOn: today, latestVersion: latest ?? last?.latestVersion }
  await db
    .insert(updateCheck)
    .values(row)
    .onConflictDoUpdate({ target: updateCheck.id, set: row })
}

/** The latest release, if it is newer than the running version. */
export async function findNewVersion(db: Db, version: string) {
  const [last] = await db.select().from(updateCheck)
  const latest = last?.latestVersion
  return latest && isNewer(latest, version) ? latest : null
}

const { compare } = new Intl.Collator("en", { numeric: true })
const isNewer = (a: string, b: string) => compare(a, b) > 0

/** Checks now, then looks every hour whether a new day has started. */
export function startUpdateCheckJob(db: Db, options: Options) {
  console.log(
    `[update-check] on: sends this version to ${new URL(options.url).host} once a day. UPDATE_CHECK=false turns it off.`,
  )
  const pass = () =>
    checkForUpdate(db, options).catch((err: Error) =>
      console.warn(`[update-check] failed, will retry: ${err.message}`),
    )
  void pass()
  // unref: the job never holds the process open.
  setInterval(pass, HOUR_MS).unref()
}
