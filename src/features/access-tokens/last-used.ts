// When a token or OAuth grant was last used, for Settings. Written at most
// once a minute per credential, and never waited for: AI clients send many
// calls at once, and each would otherwise wait for the same row's lock.

const GRANULARITY_MS = 60_000

/** By credential id: when this process last wrote it, for the last minute. */
const written = new Map<string, number>()

/** `lastUsedAt` as read with the credential; `write` saves the new time. */
export function noteUse(
  id: string,
  lastUsedAt: Date | null,
  write: (now: Date) => PromiseLike<unknown>,
) {
  const now = Date.now()
  const last = Math.max(lastUsedAt?.getTime() ?? 0, written.get(id) ?? 0)
  if (now - last <= GRANULARITY_MS) return
  written.set(id, now)
  // Leaves a newer use's entry alone.
  const forget = () => {
    if (written.get(id) === now) written.delete(id)
  }
  setTimeout(forget, GRANULARITY_MS).unref()
  write(new Date(now)).then(undefined, (error: unknown) => {
    // The next use tries again.
    forget()
    console.error("[mcp] Couldn't save when a token was last used:", error)
  })
}
