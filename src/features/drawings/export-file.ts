import {
  getNonDeletedElements,
  MIME_TYPES,
  serializeAsJSON,
} from "@excalidraw/excalidraw"
import { fetchRoomFiles } from "@/features/collab/file-transport"
import { roomPathForDrawing } from "@/features/collab/room-url"
import { buildInitialSceneData, toBinaryFiles } from "./scene"

/**
 * A stored drawing as an `.excalidraw` file, as Excalidraw's "Save to file"
 * writes it, without deleted elements. Imports Excalidraw: load it lazily,
 * client-side only.
 */
export async function toExcalidrawFile(drawing: {
  id: string
  name: string
  data: string
  storedFileIds: string[]
}): Promise<File> {
  const { initialData, isDataCorrupt } = buildInitialSceneData(drawing)
  if (isDataCorrupt) throw new Error("The drawing's scene is corrupt")
  const elements = getNonDeletedElements(initialData.elements ?? [])
  // Local serialization follows any fileId, regardless of element type or status.
  const used = new Set<string>()
  for (const element of elements) {
    if ("fileId" in element && element.fileId) used.add(String(element.fileId))
  }
  const files = await fetchRoomFiles(
    roomPathForDrawing(drawing.id),
    drawing.storedFileIds.filter((id) => used.has(id)),
  )
  const json = serializeAsJSON(
    elements,
    initialData.appState ?? {},
    toBinaryFiles(files),
    "local",
  )
  // Names can hold characters no file system allows in a file name
  const name = drawing.name.replace(/[\\/:*?"<>|]/g, "-")
  return new File([json], `${name}.excalidraw`, { type: MIME_TYPES.excalidraw })
}
