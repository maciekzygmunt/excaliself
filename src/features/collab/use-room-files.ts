/**
 * Room images over HTTP: POST `pending` images (then flip to `saved`/`error`,
 * which syncs as a delta) and GET `saved` ones this tab has no bytes for.
 */

import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw"
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type {
  BinaryFiles,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types"
import { useCallback, useEffect, useRef } from "react"
import { toast } from "sonner"
import { m } from "@/paraglide/messages"
import { BROWSER_MAX_IMAGE_BYTES } from "./browser-image-cap"
import {
  type ImageStatus,
  selectMissingFileIds,
  selectUploads,
} from "./file-sync"
import { fetchRoomFile, uploadRoomFile } from "./file-transport"
import type { SceneElement } from "./protocol"
import { MAX_DRAWING_IMAGE_BYTES } from "./room-files"
import type { RoomPath } from "./room-url"

const MAX_FETCH_ATTEMPTS = 3

// Scheduled, not left to the next frame: an idle room sends none.
const FETCH_RETRY_MS = 2_000

// Counts only unanswered attempts; a refusal is final at once.
const MAX_UPLOAD_ATTEMPTS = 3

/**
 * Solo saves and room uploads both refuse images past the drawing's cap. A
 * Room keeps removed images for undo (see `saveRoomScene`), so they still count.
 */
export function toastImageCapFull() {
  toast.error(m.collab_image_cap_title(), {
    // One toast for a batch of refusals.
    id: "image-cap-full",
    description: m.collab_image_cap_description({
      size: MAX_DRAWING_IMAGE_BYTES / 1024 / 1024,
    }),
  })
}

// One toast per kind, so a batch of refusals shows it once.
export function toastImageTooLarge() {
  toast.error(m.collab_image_too_large_title(), {
    id: "image-too-large",
    description: m.collab_image_too_large_description({
      size: BROWSER_MAX_IMAGE_BYTES / 1024 / 1024,
    }),
  })
}

export function toastImageRateLimited() {
  toast.error(m.collab_image_rate_limited_title(), {
    id: "image-rate-limited",
    description: m.collab_image_rate_limited_description(),
  })
}

export function toastImageInvalid() {
  toast.error(m.collab_image_invalid_title(), {
    id: "image-invalid",
    description: m.collab_image_invalid_description(),
  })
}

export function toastImageUploadFailed() {
  toast.error(m.collab_image_upload_failed_title(), {
    id: "image-upload-failed",
    description: m.collab_image_upload_failed_description(),
  })
}

/** Version bump syncs the flip to peers; NEVER keeps it out of local undo. */
export function markImageStatus(
  api: ExcalidrawImperativeAPI,
  fileId: string,
  status: Exclude<ImageStatus, "pending">,
) {
  const elements = api.getSceneElementsIncludingDeleted()
  let changed = false
  const next: OrderedExcalidrawElement[] = elements.map((element) => {
    if (element.type !== "image" || element.fileId !== fileId) return element
    if (element.status === status) return element
    changed = true
    return newElementWith(element, { status })
  })
  if (!changed) return
  api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.NEVER })
}

export function useRoomFiles(options: {
  /** The Room's address; null keeps both directions closed. */
  room: RoomPath | null
  excalidrawAPI: ExcalidrawImperativeAPI | null
  /** Already stored; `restore()` marks them `pending`, so skip re-uploading. */
  storedFileIds: readonly string[]
}) {
  const { room, excalidrawAPI, storedFileIds } = options

  const apiRef = useRef(excalidrawAPI)
  apiRef.current = excalidrawAPI
  const roomRef = useRef(room)
  roomRef.current = room

  /** Stored, in flight, or given up on. Claimed before the request goes out. */
  const skipUploadRef = useRef<Set<string>>(new Set(storedFileIds))
  const uploadAttemptsRef = useRef<Map<string, number>>(new Map())
  const uploadsRef = useRef<Set<Promise<unknown>>>(new Set())
  const inFlightFetchRef = useRef<Set<string>>(new Set())
  const fetchAttemptsRef = useRef<Map<string, number>>(new Map())
  const retryTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set())
  const seededForRef = useRef(room)

  const cancelRetries = useCallback(() => {
    for (const timer of retryTimersRef.current) clearTimeout(timer)
    retryTimersRef.current.clear()
  }, [])

  useEffect(() => {
    // A new room is a new drawing; drop all per-room state.
    if (seededForRef.current !== room) {
      seededForRef.current = room
      skipUploadRef.current = new Set()
      uploadAttemptsRef.current = new Map()
      inFlightFetchRef.current = new Set()
      fetchAttemptsRef.current = new Map()
      cancelRetries()
    }
    for (const fileId of storedFileIds) skipUploadRef.current.add(fileId)
  }, [room, storedFileIds, cancelRetries])

  useEffect(() => cancelRetries, [cancelRetries])

  const uploadPending = useCallback(
    (elements: readonly SceneElement[], files: BinaryFiles) => {
      const room = roomRef.current
      if (!room) return

      for (const file of selectUploads(
        elements,
        files,
        skipUploadRef.current,
      )) {
        skipUploadRef.current.add(file.fileId)
        const attempt = (uploadAttemptsRef.current.get(file.fileId) ?? 0) + 1
        uploadAttemptsRef.current.set(file.fileId, attempt)

        const upload = uploadRoomFile(room, file).then((outcome) => {
          // A network blip leaves it `pending` for the next onChange to retry.
          if (outcome === "failed" && attempt < MAX_UPLOAD_ATTEMPTS) {
            skipUploadRef.current.delete(file.fileId)
            return
          }
          // Their toasts say to add the image again; a re-add must upload.
          if (outcome === "rate-limited" || outcome === "failed") {
            skipUploadRef.current.delete(file.fileId)
            uploadAttemptsRef.current.delete(file.fileId)
          }
          const api = apiRef.current
          if (!api) return
          if (outcome === "full") toastImageCapFull()
          else if (outcome === "too-large") toastImageTooLarge()
          else if (outcome === "rate-limited") toastImageRateLimited()
          else if (outcome === "invalid") toastImageInvalid()
          else if (outcome === "failed") toastImageUploadFailed()
          markImageStatus(
            api,
            file.fileId,
            outcome === "stored" ? "saved" : "error",
          )
        })
        uploadsRef.current.add(upload)
        void upload.finally(() => uploadsRef.current.delete(upload))
      }
    },
    [],
  )

  /** Resolves once the uploads in flight now have settled. */
  const flushUploads = useCallback(async () => {
    await Promise.allSettled(uploadsRef.current)
  }, [])

  // A ref so the retry can call itself and see the latest room.
  const requestFileRef = useRef<(room: RoomPath, fileId: string) => void>(
    () => {},
  )
  requestFileRef.current = (room, fileId) => {
    if (inFlightFetchRef.current.has(fileId)) return
    const attempts = fetchAttemptsRef.current.get(fileId) ?? 0
    if (attempts >= MAX_FETCH_ATTEMPTS) return

    fetchAttemptsRef.current.set(fileId, attempts + 1)
    inFlightFetchRef.current.add(fileId)
    void fetchRoomFile(room, fileId).then((file) => {
      inFlightFetchRef.current.delete(fileId)
      if (file) return apiRef.current?.addFiles([file])

      const timer = setTimeout(() => {
        retryTimersRef.current.delete(timer)
        if (roomRef.current === room) requestFileRef.current(room, fileId)
      }, FETCH_RETRY_MS)
      retryTimersRef.current.add(timer)
    })
  }

  const fetchMissing = useCallback((elements: readonly SceneElement[]) => {
    const room = roomRef.current
    const api = apiRef.current
    if (!room || !api) return

    const known = new Set(Object.keys(api.getFiles()))
    for (const fileId of selectMissingFileIds(elements, known)) {
      requestFileRef.current(room, fileId)
    }
  }, [])

  return { uploadPending, fetchMissing, flushUploads }
}
