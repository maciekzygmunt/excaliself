import { useCallback, useEffect, useRef, useState } from "react"
import {
  buildScenePayload,
  getScenePayloadSignature,
  type SceneData,
} from "@/features/drawings/scene"
import { useDebounceCallback } from "@/hooks/use-debounce-callback"
import { addDeviceImages, writeDeviceDraft } from "./store"

/**
 * Writes an editor's changes to its device copy once they pause. The first
 * change is the scene as it opened, not an edit. `failed` means the last
 * write did not land. Set `writer` to a new id and `base` to the server
 * version the edits build on whenever the editor adopts a loaded scene, and
 * advance `base` after each save of this editor. `stored`: images the copy
 * holds that the canvas may still be loading.
 */
export function useDeviceDraft(
  owner: string | null,
  id: string | null,
  stored?: ReadonlySet<string>,
) {
  const storedRef = useRef(stored)
  storedRef.current = stored
  // Starts as the scene as it opened, so returning to it writes it back.
  const writtenSig = useRef<string | null>(null)
  /** The scene last seen, and the signature of the one the copy holds. */
  const latest = useRef<SceneData | null>(null)
  const heldSig = useRef<string | null>(null)
  const queued = useRef(0)
  const writes = useRef(Promise.resolve(true))
  const base = useRef<string | null>(null)
  const writer = useRef("")
  const [state, setState] = useState<"opened" | "written" | "failed">("opened")

  /** Images of the scene as opened that were offered to the copy. */
  const offered = useRef(new Set<string>())

  // A change made before the copy is ready, written once it is.
  const missed = useRef<SceneData | null>(null)
  const write = useDebounceCallback((scene: SceneData) => {
    if (!owner || !id) {
      missed.current = scene
      return
    }
    const payload = buildScenePayload(scene, storedRef.current)
    const sig = getScenePayloadSignature(payload)
    if (sig === writtenSig.current) {
      // No edit, but an image that just loaded may be new to the copy.
      const loaded = payload.files.filter(
        (file) => !offered.current.has(file.fileId),
      )
      if (loaded.length === 0) return
      for (const file of loaded) offered.current.add(file.fileId)
      writes.current = writes.current.then(async (ok) => {
        await addDeviceImages(owner, id, loaded).catch(() => {
          for (const file of loaded) offered.current.delete(file.fileId)
        })
        return ok
      })
      return
    }
    writtenSig.current = sig
    // Unknown until the newest write lands: each one replaces the scene.
    heldSig.current = null
    const write = ++queued.current
    // The session at queue time: a new one may start before this lands.
    const session = { writer: writer.current, base: base.current }
    writes.current = writes.current
      .then(() =>
        writeDeviceDraft(owner, id, payload, session.writer, session.base),
      )
      .catch(() => false)
      .then((ok) => {
        // A failed write is retried by the next change.
        if (ok && write === queued.current) heldSig.current = sig
        if (!ok && writtenSig.current === sig) writtenSig.current = null
        setState(ok ? "written" : "failed")
        return ok
      })
  }, 300)

  const opened = useRef(false)
  const onChange = useCallback(
    (scene: SceneData) => {
      latest.current = scene
      if (!opened.current) {
        opened.current = true
        writtenSig.current = getScenePayloadSignature(
          buildScenePayload(scene, storedRef.current),
        )
        heldSig.current = writtenSig.current
        return
      }
      write.run(scene)
    },
    [write],
  )

  /** Writes what's waiting. Resolves whether the device holds the edits. */
  const flush = useCallback(() => {
    write.flush()
    return writes.current
  }, [write])

  /** Whether the last edit has landed on the device. */
  const holdsLatest = useCallback(
    () =>
      latest.current !== null &&
      getScenePayloadSignature(
        buildScenePayload(latest.current, storedRef.current),
      ) === heldSig.current,
    [],
  )

  useEffect(() => {
    const scene = missed.current
    if (!owner || !id || !scene) return
    missed.current = null
    write.run(scene)
  }, [owner, id, write])

  useEffect(() => () => write.flush(), [write])

  return { onChange, flush, holdsLatest, state, writer, base }
}
