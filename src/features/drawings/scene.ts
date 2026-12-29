import {
  CaptureUpdateAction,
  getNonDeletedElements,
  hashString,
  restoreAppState,
  restoreElements,
  serializeAsJSON,
} from "@excalidraw/excalidraw"
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from "@excalidraw/excalidraw/types"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { BROWSER_MAX_IMAGE_BYTES } from "@/features/collab/browser-image-cap"
import { parseFileUpload } from "@/features/collab/room-files"
import { drawingShareQueryOptions } from "@/features/shares/queries"
import { m } from "@/paraglide/messages"
import { drawingQueryOptions, drawingsQueryOptions } from "./queries"
import { sceneText } from "./search"
import { type getDrawing, saveDrawingScene } from "./server"

export type SceneData = {
  elements: readonly ExcalidrawElement[]
  appState: AppState
  files: BinaryFiles
}

export type PersistedFile = {
  fileId: string
  mimeType: string
  dataUrl: string
  createdAt?: Date | string | null
}

export type ScenePayload = {
  data: string
  /** Images whose bytes the canvas has. Stored ones may still be loading. */
  files: PersistedFile[]
  /** Every image the scene uses: `files`, and stored ones not loaded yet. */
  fileIds: string[]
  /**
   * Stored images removed from the scene before they loaded. They stay stored,
   * as an undo would find their bytes nowhere else.
   */
  keepFileIds: string[]
  /** The words in the scene, as the server derives them. */
  searchText: string
  dataHash: number
}

/**
 * Images a live element uses. Excalidraw keeps an image's bytes after its
 * element is deleted (for undo); leaving those out drops the stored row.
 */
function liveImageIds(elements: readonly ExcalidrawElement[]): Set<string> {
  const referenced = new Set<string>()
  for (const element of elements) {
    if (
      element.type === "image" &&
      !element.isDeleted &&
      element.status !== "error" &&
      element.fileId
    ) {
      referenced.add(element.fileId)
    }
  }
  return referenced
}

// The canvas asks on every change, up to 60 times a second.
const withinCap = new WeakSet<BinaryFileData>()

/** Reads an image's bytes only when its length alone can't tell, and once. */
function isOversized(fileId: string, file: BinaryFileData) {
  if (withinCap.has(file)) return false
  const dataUrl: string = file.dataURL
  const isBase64 = dataUrl.slice(0, dataUrl.indexOf(",")).endsWith(";base64")
  if (
    !(isBase64 && dataUrl.length * 0.75 <= BROWSER_MAX_IMAGE_BYTES) &&
    parseFileUpload(fileId, { dataUrl }, BROWSER_MAX_IMAGE_BYTES).status ===
      "too-large"
  )
    return true
  withinCap.add(file)
  return false
}

/**
 * Unstored images over the upload cap. The server would refuse them, so the
 * canvas flags them `error` as a room does. Stored ones load `pending` too,
 * hence `stored`.
 */
export function selectOversizedImages(
  elements: readonly ExcalidrawElement[],
  files: BinaryFiles,
  stored: ReadonlySet<string>,
): string[] {
  return elements.flatMap((element) => {
    if (element.type !== "image" || element.isDeleted) return []
    const { fileId, status } = element
    if (!fileId || status === "error" || stored.has(fileId)) return []
    const file = files[fileId]
    return file?.dataURL && isOversized(fileId, file) ? [fileId] : []
  })
}

type SerializedScene = Pick<ScenePayload, "data" | "dataHash" | "searchText">

// A pan or a selection leaves the elements alone, and autosave and the device
// copy each build the payload of the same change.
const serialized = new WeakMap<
  readonly ExcalidrawElement[],
  { versions: number[]; storedState: string; parts: SerializedScene }
>()

/**
 * The slow parts of a payload, kept until something in them changes.
 * Excalidraw edits elements in place, but raises their version each time.
 */
function serializeScene({ elements, appState }: SceneData): SerializedScene {
  // An empty scene holds just the app state that is stored.
  const storedState = serializeAsJSON([], appState, {}, "database")
  const last = serialized.get(elements)
  if (
    last?.storedState === storedState &&
    elements.every(({ version }, index) => version === last.versions[index])
  )
    return last.parts
  // Excalidraw no longer drops deleted elements when it serializes.
  const drawn = getNonDeletedElements(elements)
  const data = serializeAsJSON(drawn, appState, {}, "database")
  const parts = {
    data,
    dataHash: hashString(data),
    searchText: sceneText(drawn),
  }
  const versions = elements.map(({ version }) => version)
  serialized.set(elements, { versions, storedState, parts })
  return parts
}

/** `stored`: images the server holds, which the canvas may still be loading. */
export function buildScenePayload(
  scene: SceneData,
  stored?: ReadonlySet<string>,
): ScenePayload {
  const { files } = scene
  const live = liveImageIds(scene.elements)
  const fileIds = [...live].filter(
    (fileId) => files[fileId] || stored?.has(fileId),
  )
  return {
    ...serializeScene(scene),
    files: fileIds.flatMap((fileId) => {
      const file = files[fileId]
      if (!file) return []
      const { mimeType, dataURL: dataUrl } = file
      return [{ fileId, mimeType, dataUrl }]
    }),
    fileIds,
    keepFileIds: [...(stored ?? [])].filter(
      (fileId) => !live.has(fileId) && !files[fileId],
    ),
  }
}

/**
 * Fingerprint of the persisted payload itself, so dedup compares exactly what
 * would be stored and can't drift from Excalidraw's persistence rules. By id,
 * as an id's bytes never change: a stored image that loads is not an edit.
 */
export function getScenePayloadSignature(payload: ScenePayload) {
  return `${payload.dataHash}|${payload.fileIds.join(",")}`
}

export function toBinaryFiles(
  persistedFiles: PersistedFile[] | null | undefined,
): BinaryFiles {
  const files: BinaryFiles = {}
  for (const file of persistedFiles ?? []) {
    const createdMs = file.createdAt ? new Date(file.createdAt).getTime() : 0
    files[file.fileId] = {
      id: file.fileId,
      mimeType: file.mimeType,
      dataURL: file.dataUrl,
      created: Number.isFinite(createdMs) ? createdMs : 0,
    } as BinaryFiles[string]
  }
  return files
}

function parseSceneData(raw: string | undefined | null): {
  parsed: ExcalidrawInitialDataState | null
  isCorrupt: boolean
} {
  if (!raw) return { parsed: null, isCorrupt: false }
  try {
    return {
      parsed: JSON.parse(raw) as ExcalidrawInitialDataState,
      isCorrupt: false,
    }
  } catch {
    return { parsed: null, isCorrupt: true }
  }
}

export function buildInitialSceneData(
  drawing: { data: string; files?: PersistedFile[] | null } | null | undefined,
): { initialData: ExcalidrawInitialDataState; isDataCorrupt: boolean } {
  const files = toBinaryFiles(drawing?.files)
  const { parsed, isCorrupt } = parseSceneData(drawing?.data)
  const appState = restoreAppState(parsed?.appState, null)
  // JSON persistence flattens collaborators to a plain object; Excalidraw
  // requires a Map.
  appState.collaborators = new Map()
  return {
    initialData: {
      elements: restoreElements(parsed?.elements, null),
      appState,
      files,
    },
    isDataCorrupt: isCorrupt,
  }
}

// The canvas owns the scene once open, so a save mirrored into the cache must
// not re-render it. Unchanged parts keep their reference.
const openDrawing = (drawing: OpenedDrawing | null) =>
  drawing && {
    name: drawing.name,
    space: drawing.space,
    storedFileIds: drawing.storedFileIds,
  }
type OpenedDrawing = NonNullable<Awaited<ReturnType<typeof getDrawing>>>

/**
 * The drawing an editor opened. The scene is read once: the caller keys its
 * canvas by drawing. Report later loads and saves to `setDataCorrupt`.
 */
export function useDrawingScene(id: string) {
  const queryClient = useQueryClient()
  const options = drawingQueryOptions(id)
  const { data: drawing } = useQuery({ ...options, select: openDrawing })
  const [initialData, setInitialData] =
    useState<ExcalidrawInitialDataState | null>(null)
  const [isDataCorrupt, setDataCorrupt] = useState(false)
  // Set during render, so the canvas mounts in the same commit.
  if (drawing && !initialData) {
    const scene = buildInitialSceneData(
      queryClient.getQueryData(options.queryKey),
    )
    setInitialData(scene.initialData)
    setDataCorrupt(scene.isDataCorrupt)
  }
  return { drawing, initialData, isDataCorrupt, setDataCorrupt }
}

/**
 * After a room ends (link stopped, dead, or gone on reconnect), this tab's
 * scene may be stale: guests drew while it slept. Loads the stored scene into
 * the canvas. True from the render the share goes away until that lands;
 * autosave must stay paused meanwhile, or the stale scene overwrites theirs.
 * `useRoomFiles` fetches the images this tab lacks, from the refreshed query.
 */
export function useReloadSceneAfterRoom(
  drawingId: string,
  isSharedSpace: boolean,
  excalidrawAPI: ExcalidrawImperativeAPI | null,
  /** Holds autosave when the loaded scene can't be read. */
  setDataCorrupt: (isDataCorrupt: boolean) => void,
) {
  const queryClient = useQueryClient()
  const [wasShared, setWasShared] = useState(isSharedSpace)
  const [reloading, setReloading] = useState(false)
  // Set during render, so the same commit already holds autosave.
  if (wasShared !== isSharedSpace) {
    setWasShared(isSharedSpace)
    if (!isSharedSpace) setReloading(true)
  }

  useEffect(() => {
    if (!reloading || !excalidrawAPI) return
    let cancelled = false
    // An in-flight request may have read the scene before the Room closed.
    // Do not let fetchQuery reuse that response for the handoff.
    const options = drawingQueryOptions(drawingId)
    const detail = { queryKey: options.queryKey, exact: true }
    let pending = true
    void queryClient.cancelQueries(detail)
    queryClient.fetchQuery({ ...options, staleTime: 0 }).then(
      (drawing) => {
        pending = false
        // Gone: nothing to load, and nothing may be saved.
        if (cancelled || !drawing) return
        const { initialData, isDataCorrupt } = buildInitialSceneData(drawing)
        setDataCorrupt(isDataCorrupt)
        // The corrupt-scene pause guards that case; don't blank the canvas.
        if (!isDataCorrupt) {
          excalidrawAPI.updateScene({
            elements: initialData.elements,
            captureUpdate: CaptureUpdateAction.NEVER,
          })
        }
        setReloading(false)
      },
      () => {
        if (cancelled) return
        pending = false
        // A failed refetch retains the old scene. The next open would use
        // that cached value immediately, even after the Room retry succeeded.
        queryClient.removeQueries(detail)
        toast.error(m.drawings_reload_failed(), {
          id: `scene-reload:${drawingId}`,
          duration: Number.POSITIVE_INFINITY,
          description: m.drawings_reload_failed_hint(),
        })
      },
    )
    return () => {
      cancelled = true
      // Leaving before the refresh finishes must also discard that old scene.
      if (pending) queryClient.removeQueries(detail)
    }
  }, [reloading, excalidrawAPI, drawingId, queryClient, setDataCorrupt])

  return reloading
}

/**
 * Images the scene opened with, and every one the server has held since. A
 * refetch can add or drop one the scene uses (another tab uploaded or removed
 * it). Following that would make an untouched scene look edited, and autosave
 * would write it over the other tab's. Only this canvas's own saves drop one:
 * see `useSaveScenePayload`.
 */
export function useKnownStoredIds(
  opened: readonly ExcalidrawElement[] | null | undefined,
  storedFileIds: readonly string[],
) {
  const known = useRef<Set<string>>(new Set()).current
  const isSeeded = useRef(false)
  if (opened && !isSeeded.current) {
    isSeeded.current = true
    for (const fileId of liveImageIds(opened)) known.add(fileId)
  }
  for (const fileId of storedFileIds) known.add(fileId)
  return known
}

/**
 * After a save, `known` is what the server holds. `onOverCap` gets images it
 * refused, as the drawing's image cap is full; `onEvicted`, removed ones it
 * dropped to make room.
 */
export function useSaveScenePayload(
  id: string,
  known: Set<string>,
  onOverCap: (fileIds: string[]) => void,
  onEvicted: (files: BinaryFileData[]) => void,
) {
  const queryClient = useQueryClient()
  // A later save may have been built before the canvas got these, or after
  // the canvas closed.
  const evictedRef = useRef(new Map<string, PersistedFile>())
  return useCallback(
    async (payload: ScenePayload) => {
      const files = [
        ...payload.files,
        ...[...evictedRef.current.values()].filter(
          ({ fileId }) =>
            payload.fileIds.includes(fileId) &&
            !payload.files.some((file) => file.fileId === fileId),
        ),
      ]
      const send = (files: PersistedFile[]) =>
        saveDrawingScene({
          data: {
            id,
            data: payload.data,
            files: files.map(({ fileId, dataUrl }) => ({ fileId, dataUrl })),
            keepFileIds: payload.keepFileIds,
          },
        })
      // Image bytes go up once: skip what the last committed save stored.
      const stored = new Set(
        queryClient.getQueryData(drawingQueryOptions(id).queryKey)
          ?.storedFileIds,
      )
      let result = await send(files.filter((file) => !stored.has(file.fileId)))
      const overCap = new Set<string>()
      const evicted: PersistedFile[] = []
      if (result.status === "saved") {
        for (const fileId of result.overCapFileIds) overCap.add(fileId)
        evicted.push(...result.evictedFiles)
        // The server lost some (another tab removed them): send those too.
        const missing = new Set(result.missingFileIds)
        const resend = files.filter((file) => missing.has(file.fileId))
        if (resend.length > 0) result = await send(resend)
        if (result.status === "saved") {
          for (const fileId of result.overCapFileIds) overCap.add(fileId)
          evicted.push(...result.evictedFiles)
        }
      }
      // Before anything else: an undo finds these bytes nowhere else.
      if (evicted.length > 0) {
        for (const file of evicted) evictedRef.current.set(file.fileId, file)
        onEvicted(Object.values(toBinaryFiles(evicted)))
      }
      // Shared or moved to Team elsewhere: refetching the share and the
      // drawing flips this canvas to a Room, and joining it reconciles the
      // local scene.
      if (result.status !== "saved") {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: drawingShareQueryOptions(id).queryKey,
          }),
          queryClient.invalidateQueries({
            queryKey: drawingQueryOptions(id).queryKey,
            exact: true,
          }),
        ])
        return "skipped"
      }
      if (overCap.size > 0) onOverCap([...overCap])
      // Another tab removed these, and their bytes are still loading here.
      const unsent = new Set(
        result.missingFileIds.filter((fileId) =>
          payload.fileIds.includes(fileId),
        ),
      )
      // Mirror the committed payload into the caches instead of invalidating:
      // the client already has what a refetch would bring. The edit time is the
      // server's: it names the drawing's preview, so any other would fetch
      // that twice.
      const { updatedAt } = result
      const storedFileIds = [
        ...payload.fileIds.filter(
          (fileId) => !overCap.has(fileId) && !unsent.has(fileId),
        ),
        ...payload.keepFileIds.filter(
          (fileId) =>
            stored.has(fileId) &&
            !evicted.some((file) => file.fileId === fileId),
        ),
      ]
      known.clear()
      for (const fileId of storedFileIds) known.add(fileId)
      queryClient.setQueryData(drawingQueryOptions(id).queryKey, (prev) => {
        if (!prev) return prev
        return {
          ...prev,
          data: payload.data,
          updatedAt,
          storedFileIds,
        }
      })
      queryClient.setQueryData(drawingsQueryOptions().queryKey, (drawings) =>
        drawings?.map((drawing) =>
          drawing.id === id
            ? { ...drawing, searchText: payload.searchText, updatedAt }
            : drawing,
        ),
      )
      // Unsaved until they load: the next change then sends them.
      return unsent.size > 0 ? "skipped" : "saved"
    },
    [id, known, queryClient, onOverCap, onEvicted],
  )
}
