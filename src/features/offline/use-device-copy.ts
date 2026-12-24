import { useQueryClient } from "@tanstack/react-query"
import { useCallback, useEffect, useRef, useState } from "react"
import { fetchRoomFiles } from "@/features/collab/file-transport"
import { roomPathForDrawing } from "@/features/collab/room-url"
import { drawingQueryOptions } from "@/features/drawings/queries"
import type { ScenePayload } from "@/features/drawings/scene"
import { sceneRevision } from "@/features/drawings/scene-revision"
import {
  isDeviceDrawingKept,
  keepDeviceDrawing,
  markDeviceDrawingSaved,
} from "./store"
import { holdDeviceDrawing } from "./sync"
import { useDeviceDraft } from "./use-device-draft"

const RETRY_MS = 10_000

/**
 * Keeps a private drawing open in the online editor on this device: the
 * stored version, once its images are fetched, then each edit. Autosave still
 * writes the server; report each save through `saving`, so the copy turns
 * clean.
 */
export function useDeviceCopy(
  owner: string | undefined,
  id: string,
  /** From `useKnownStoredIds`. */
  stored: ReadonlySet<string>,
  enabled: boolean,
) {
  const [kept, setKept] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const draft = useDeviceDraft(kept && owner ? owner : null, kept, stored)
  const { flush: flushDraft, writer, base } = draft

  useEffect(() => {
    if (!enabled || !owner) return
    const { granted, release } = holdDeviceDrawing(owner, id)
    let active = true
    // Closed before its images came: a copy written now could replace a newer
    // one, as the lock is gone.
    const abort = new AbortController()
    let retry: ReturnType<typeof setTimeout>
    const keep = async () => {
      // Re-read by each try: a save may have changed the scene and its images.
      const open = queryClient.getQueryData(drawingQueryOptions(id).queryKey)
      if (!active || !open) return
      const { storedFileIds } = open
      const revision = await sceneRevision(open.data)
      if (!(await isDeviceDrawingKept(owner, id, revision, storedFileIds))) {
        const files = await fetchRoomFiles(
          roomPathForDrawing(id),
          storedFileIds,
          abort.signal,
        ).catch(() => null)
        if (!active) return
        if (!files) {
          retry = setTimeout(start, RETRY_MS)
          return
        }
        await keepDeviceDrawing(owner, { ...open, files }, revision)
      }
      if (!active) return
      // A new session: edits from here build on the scene just kept.
      writer.current = crypto.randomUUID()
      base.current = revision
      setKept(id)
    }
    const start = () => void granted.then(keep).catch(() => {})
    start()
    return () => {
      active = false
      clearTimeout(retry)
      abort.abort()
      release()
      setKept(null)
    }
  }, [enabled, owner, id, base, writer, queryClient])

  const acknowledge = useCallback(
    (copy: string, payload: ScenePayload, session: string) => {
      if (!owner) return
      void flushDraft()
        .then(async (written) => {
          // The copy holds an older scene. With this save as its base, a
          // sync would upload it over the save.
          if (!written) return
          const revision = await sceneRevision(payload.data)
          await markDeviceDrawingSaved(owner, copy, payload, revision, session)
          if (writer.current === session) base.current = revision
        })
        .catch(() => {})
    },
    [owner, flushDraft, writer, base],
  )

  // A save that lands while the copy is still being kept: applied once it is.
  const early = useRef<ScenePayload | null>(null)
  useEffect(() => {
    const payload = early.current
    if (!kept || !payload) return
    early.current = null
    acknowledge(kept, payload, writer.current)
  }, [kept, acknowledge, writer])
  // Read when a save lands, which can be after the copy got ready.
  const latest = useRef({ kept, acknowledge })
  latest.current = { kept, acknowledge }

  /**
   * Call as a save starts; call what it returns with the payload once the
   * server stored it. Bound to the session the save started in, or, if it
   * started before the copy was ready, to the session the copy began.
   */
  const saving = useCallback(() => {
    const session = latest.current.kept ? writer.current : null
    return (payload: ScenePayload) => {
      const { kept, acknowledge } = latest.current
      if (kept) acknowledge(kept, payload, session ?? writer.current)
      else early.current = payload
    }
  }, [writer])

  /** Resolves whether this device holds every edit so far. */
  const flush = useCallback(
    async () => kept !== null && (await flushDraft()),
    [kept, flushDraft],
  )

  /** Edits land on the device as they're made. */
  const keeping = kept !== null && draft.state !== "failed"

  /** Whether the edits are safe here even if the tab closes now. */
  const { holdsLatest: draftHoldsLatest } = draft
  const holdsLatest = useCallback(
    () => keeping && draftHoldsLatest(),
    [keeping, draftHoldsLatest],
  )

  return { onChange: draft.onChange, flush, holdsLatest, saving, keeping }
}
