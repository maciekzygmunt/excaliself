/**
 * A canvas's images over HTTP: GET the stored ones it opened without, and in a
 * Room, POST `pending` images (then flip to `saved`/`error`, which syncs as a
 * delta) and GET peers' `saved` ones.
 */

import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw"
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type {
  BinaryFileData,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawProps,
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

// Images arriving together reach the canvas in one `addFiles`, as each call
// repaints it. A timer, since a hidden tab gets no animation frames.
const ADD_FILES_MS = 50

// Counts only unanswered attempts; a refusal is final at once. The waits add up
// to 124 s, as a dead connection can take 95 s to show: 35 s of silence, then
// the browser's 60 s close timeout. From there the upload waits for the rejoin.
const MAX_UPLOAD_ATTEMPTS = 6
const UPLOAD_RETRY_MS = 4_000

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

function toastImageUploadWaiting() {
  toast.warning(m.collab_image_upload_waiting_title(), {
    // The failure's id, so giving up replaces it.
    id: "image-upload-failed",
    description: m.collab_image_upload_waiting_description(),
  })
}

function toastImagesLoading() {
  toast.info(m.collab_images_loading_title(), {
    id: "images-loading",
    description: m.collab_images_loading_description(),
  })
}

function toastImagesMissing() {
  toast.error(m.collab_images_missing_title(), {
    id: "images-missing",
    description: m.collab_images_missing_description(),
  })
}

/** The image files of the selection, those inside selected frames included. */
function selectedImageIds(api: ExcalidrawImperativeAPI): string[] {
  const { selectedElementIds } = api.getAppState()
  return api
    .getSceneElements()
    .flatMap((element) =>
      element.type === "image" &&
      element.fileId &&
      (selectedElementIds[element.id] ||
        (element.frameId && selectedElementIds[element.frameId]))
        ? [element.fileId]
        : [],
    )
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

type UnsettledUpload = {
  /** Unanswered attempts since the last (re)connect. */
  failures: number
  /** The user knows it isn't saved yet; one toast per image. */
  told: boolean
  timer?: ReturnType<typeof setTimeout>
}

export function useRoomFiles(options: {
  /** The Room's address; null uploads nothing. */
  room: RoomPath | null
  /** Where this visitor reads the drawing's images, in a Room or not. */
  source: RoomPath
  excalidrawAPI: ExcalidrawImperativeAPI | null
  /**
   * Images the server holds. The canvas opens without their bytes, so they are
   * fetched here. `restore()` marks them `pending`; they are not re-uploaded.
   */
  storedFileIds: readonly string[]
  /** The Room dropped; failed uploads wait until it is back. */
  reconnecting: boolean
  /** Puts the Room's waiting edits on the canvas. */
  mergeIncoming: () => void
}) {
  const {
    room,
    source,
    excalidrawAPI,
    storedFileIds,
    reconnecting,
    mergeIncoming,
  } = options

  const apiRef = useRef(excalidrawAPI)
  apiRef.current = excalidrawAPI
  const roomRef = useRef(room)
  roomRef.current = room
  const reconnectingRef = useRef(reconnecting)
  reconnectingRef.current = reconnecting

  /** Stored, in flight, waiting, or refused. Claimed before the request goes out. */
  const skipUploadRef = useRef<Set<string>>(new Set(storedFileIds))
  /** In flight or waiting for another try. */
  const unsettledRef = useRef<Map<string, UnsettledUpload>>(new Map())
  /** Replaced on each reconnect, which restarts the uploads in flight. */
  const uploadAbortRef = useRef(new AbortController())
  const uploadsRef = useRef<Set<Promise<unknown>>>(new Set())
  /** The scene with nothing left to upload; a pan reports it again and again. */
  const uploadedSceneRef = useRef<{
    elements: readonly SceneElement[]
    files: BinaryFiles
  } | null>(null)
  const seededForRef = useRef(room)

  useEffect(() => {
    // A new room is a new drawing; drop all per-room state.
    if (seededForRef.current !== room) {
      seededForRef.current = room
      skipUploadRef.current = new Set()
      uploadedSceneRef.current = null
    }
    for (const fileId of storedFileIds) skipUploadRef.current.add(fileId)
  }, [room, storedFileIds])

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new room drops the old one's uploads.
  useEffect(() => {
    const unsettled = new Map<string, UnsettledUpload>()
    unsettledRef.current = unsettled
    return () => {
      for (const { timer } of unsettled.values()) clearTimeout(timer)
      // One still in flight must not schedule another try.
      unsettledRef.current = new Map()
    }
  }, [room])

  /** Loaded, loading, or given up on. */
  const requestedRef = useRef<Set<string>>(new Set())
  const downloadsRef = useRef<Map<string, Promise<unknown>>>(new Map())
  /** Given up on. */
  const failedRef = useRef<Set<string>>(new Set())
  const arrivedRef = useRef<BinaryFileData[]>([])
  const addTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Before the effect that requests: leaving a drawing stops its downloads.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new source is a new drawing.
  useEffect(() => {
    const abort = new AbortController()
    abortRef.current = abort
    requestedRef.current = new Set()
    downloadsRef.current = new Map()
    failedRef.current = new Set()
    return () => {
      abort.abort()
      if (addTimerRef.current) clearTimeout(addTimerRef.current)
      addTimerRef.current = null
      arrivedRef.current = []
    }
  }, [source])

  const addArrived = useCallback(() => {
    if (addTimerRef.current) clearTimeout(addTimerRef.current)
    addTimerRef.current = null
    const files = arrivedRef.current.splice(0)
    if (files.length > 0) apiRef.current?.addFiles(files)
  }, [])

  const requestFile = useCallback(
    (fileId: string) => {
      const signal = abortRef.current?.signal
      if (requestedRef.current.has(fileId)) return
      requestedRef.current.add(fileId)
      const download = fetchRoomFile(source, fileId, signal).then((file) => {
        if (signal?.aborted) return
        downloadsRef.current.delete(fileId)
        if (!file) {
          failedRef.current.add(fileId)
          return
        }
        arrivedRef.current.push(file)
        addTimerRef.current ??= setTimeout(addArrived, ADD_FILES_MS)
      })
      downloadsRef.current.set(fileId, download)
    },
    [source, addArrived],
  )

  useEffect(() => {
    if (!excalidrawAPI) return
    const files = excalidrawAPI.getFiles()
    for (const fileId of storedFileIds) if (!files[fileId]) requestFile(fileId)
  }, [excalidrawAPI, storedFileIds, requestFile])

  const retryFailed = useCallback(() => {
    const failed = [...failedRef.current]
    failedRef.current.clear()
    for (const fileId of failed) {
      requestedRef.current.delete(fileId)
      requestFile(fileId)
    }
  }, [requestFile])

  /**
   * For a file export: resolves once the drawing's images are on the canvas.
   * Ones that failed get another try, then a warning, as Excalidraw writes the
   * file either way.
   */
  const imagesLoaded = useCallback<NonNullable<ExcalidrawProps["onExport"]>>(
    async (_type, { elements, files }) => {
      const api = apiRef.current
      const signal = abortRef.current?.signal
      const used = new Set(
        elements.flatMap((element) =>
          element.type === "image" && !element.isDeleted && element.fileId
            ? [element.fileId]
            : [],
        ),
      )
      retryFailed()
      await Promise.all(downloadsRef.current.values())
      if (!signal?.aborted) {
        addArrived()
        if ([...used].some((fileId) => failedRef.current.has(fileId)))
          toastImagesMissing()
        return
      }
      // The user left the drawing. Its canvas dropped the images, but the file
      // is still written from it.
      const loaded = await Promise.all(
        [...used].map(
          async (fileId) =>
            files[fileId] ?? (await fetchRoomFile(source, fileId)),
        ),
      )
      const found = loaded.filter((file) => file !== null)
      if (found.length < loaded.length) toastImagesMissing()
      api?.addFiles(found)
    },
    [source, retryFailed, addArrived],
  )

  // The clipboard takes an image's bytes along. Pasted into another drawing
  // without them, the image could never load there.
  useEffect(() => {
    const holdCopy = (event: Event) => {
      const api = apiRef.current
      const { activeElement } = document
      if (!api) return
      const files = api.getFiles()
      const missing = new Set(
        [...requestedRef.current].filter((id) => !files[id]),
      )
      if (
        missing.size === 0 ||
        !activeElement?.closest(".excalidraw") ||
        activeElement.matches("input, textarea, [contenteditable]") ||
        !selectedImageIds(api).some((id) => missing.has(id))
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      toastImagesLoading()
      retryFailed()
    }
    // Excalidraw cuts on the key; the browser's Edit menu sends only `cut`.
    const holdCut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "x") holdCopy(event)
    }
    // Capture: ahead of Excalidraw's own listeners.
    document.addEventListener("copy", holdCopy, true)
    document.addEventListener("cut", holdCopy, true)
    document.addEventListener("keydown", holdCut, true)
    return () => {
      document.removeEventListener("copy", holdCopy, true)
      document.removeEventListener("cut", holdCopy, true)
      document.removeEventListener("keydown", holdCut, true)
    }
  }, [retryFailed])

  const uploadPendingRef = useRef<
    (elements: readonly SceneElement[], files: BinaryFiles) => void
  >(() => {})
  const retryUploads = useCallback((fileIds: Iterable<string>) => {
    for (const fileId of fileIds) skipUploadRef.current.delete(fileId)
    uploadedSceneRef.current = null
    const api = apiRef.current
    if (api)
      uploadPendingRef.current(
        api.getSceneElementsIncludingDeleted(),
        api.getFiles(),
      )
  }, [])

  const uploadPending = useCallback(
    (elements: readonly SceneElement[], files: BinaryFiles) => {
      const room = roomRef.current
      if (!room) return
      const uploaded = uploadedSceneRef.current
      if (uploaded?.elements === elements && uploaded.files === files) return
      uploadedSceneRef.current = { elements, files }

      for (const file of selectUploads(
        elements,
        files,
        skipUploadRef.current,
      )) {
        skipUploadRef.current.add(file.fileId)
        const unsettled = unsettledRef.current
        const state = unsettled.get(file.fileId) ?? {
          failures: 0,
          told: false,
        }
        unsettled.set(file.fileId, state)
        const { signal } = uploadAbortRef.current

        const upload = uploadRoomFile(room, file, signal).then((outcome) => {
          if (outcome === "failed") {
            // The reconnect started it again, or the drawing was left.
            if (signal.aborted || unsettledRef.current !== unsettled) return
            state.failures++
            const waiting = reconnectingRef.current
            if (waiting || state.failures < MAX_UPLOAD_ATTEMPTS) {
              // A single blip stays quiet.
              if (!state.told && (waiting || state.failures > 1)) {
                state.told = true
                toastImageUploadWaiting()
              }
              if (!waiting)
                state.timer = setTimeout(
                  () => retryUploads([file.fileId]),
                  UPLOAD_RETRY_MS * 2 ** (state.failures - 1),
                )
              return
            }
          }
          unsettled.delete(file.fileId)
          // Their toasts say to add the image again; a re-add must upload.
          if (outcome === "rate-limited" || outcome === "failed") {
            skipUploadRef.current.delete(file.fileId)
            uploadedSceneRef.current = null
          }
          const api = apiRef.current
          if (!api) return
          if (outcome === "full") toastImageCapFull()
          else if (outcome === "too-large") toastImageTooLarge()
          else if (outcome === "rate-limited") toastImageRateLimited()
          else if (outcome === "invalid") toastImageInvalid()
          else if (outcome === "failed") toastImageUploadFailed()
          // A waiting copy of the image would win over the status.
          mergeIncoming()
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
    [retryUploads, mergeIncoming],
  )
  uploadPendingRef.current = uploadPending

  // Back in the room: start over whatever is not stored. An upload still in
  // flight may hang on the dead connection.
  const wasReconnectingRef = useRef(false)
  useEffect(() => {
    const rejoined = wasReconnectingRef.current && !reconnecting
    wasReconnectingRef.current = reconnecting
    if (!rejoined) return
    uploadAbortRef.current.abort()
    uploadAbortRef.current = new AbortController()
    for (const state of unsettledRef.current.values()) {
      clearTimeout(state.timer)
      state.failures = 0
    }
    retryUploads(unsettledRef.current.keys())
  }, [reconnecting, retryUploads])

  /** Resolves once the uploads in flight now have settled. */
  const flushUploads = useCallback(async () => {
    await Promise.allSettled(uploadsRef.current)
  }, [])

  const fetchMissing = useCallback(
    (elements: readonly SceneElement[]) => {
      const api = apiRef.current
      if (!api) return
      const known = new Set(Object.keys(api.getFiles()))
      for (const fileId of selectMissingFileIds(elements, known))
        requestFile(fileId)
    },
    [requestFile],
  )

  return { uploadPending, fetchMissing, flushUploads, imagesLoaded }
}
