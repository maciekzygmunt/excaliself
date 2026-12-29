import { useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"
import { toast } from "sonner"
import type { Space } from "@/db/schema"
import { clientOnlyImport } from "@/lib/client-only-import"
import { mapPool } from "@/lib/map-pool"
import { m } from "@/paraglide/messages"
import { drawingsQueryOptions } from "./queries"
import { importDrawingFile } from "./server"

// Client-only: @excalidraw/excalidraw is not server-safe.
const loadExcalidraw = import.meta.env.SSR
  ? clientOnlyImport
  : () => import("@excalidraw/excalidraw")

/** "Plan.excalidraw" → "Plan", also for .json and .excalidraw.png exports. */
const drawingName = (fileName: string) =>
  fileName.replace(/(\.(excalidraw|json|png|svg))+$/i, "")

const IMPORT_CONCURRENCY = 3

/**
 * A file's scene as the server takes it. Excalidraw's export picks the
 * appState to keep; elements and images go as they are, so images are never
 * turned into JSON and back.
 */
export async function readScene(
  {
    getNonDeletedElements,
    loadFromBlob,
    serializeAsJSON,
  }: Awaited<ReturnType<typeof loadExcalidraw>>,
  file: File,
) {
  const scene = await loadFromBlob(file, null, null)
  const elements = getNonDeletedElements(scene.elements)
  const used = new Set<string>(
    elements.flatMap((element) =>
      element.type === "image" && element.fileId ? [element.fileId] : [],
    ),
  )
  return {
    ...JSON.parse(serializeAsJSON([], scene.appState, {}, "local")),
    elements,
    files: Object.fromEntries(
      Object.entries(scene.files).filter(([id]) => used.has(id)),
    ),
  }
}

export type ImportTarget = { folderId: string | null; space: Space }

/**
 * Imports files dropped from the computer as new drawings, one request per
 * file, with a progress toast. Excalidraw reads each file, so old versions
 * and .png/.svg exports with the scene embedded work too.
 */
export function useImportDrawingFiles() {
  const queryClient = useQueryClient()

  return useCallback(
    async (files: File[], target: ImportTarget) => {
      const toastId = toast.loading(
        m.drawings_import_files({ count: files.length }),
      )
      const excalidraw = await loadExcalidraw()
      let done = 0
      const results = await mapPool(files, IMPORT_CONCURRENCY, async (file) => {
        try {
          return await importDrawingFile({
            data: {
              name: drawingName(file.name),
              ...target,
              lastModified: file.lastModified,
              content: await readScene(excalidraw, file),
            },
          })
        } catch {
          return null
        } finally {
          done++
          if (done < files.length)
            toast.loading(
              m.drawings_import_progress({
                current: done + 1,
                total: files.length,
              }),
              { id: toastId },
            )
        }
      })
      const failed = files
        .filter((_, index) => results[index] === null)
        .map((file) => file.name)
      const skippedImages = results.reduce(
        (total, result) => total + (result?.skippedImages ?? 0),
        0,
      )

      await queryClient.invalidateQueries(drawingsQueryOptions())

      const imported = files.length - failed.length
      if (imported === 0) {
        toast.error(
          files.length === 1
            ? m.drawings_import_failed_one({ name: files[0].name })
            : m.drawings_import_failed({ count: files.length }),
          { id: toastId, description: m.drawings_import_supported() },
        )
        return
      }
      const notes = [
        failed.length > 0 &&
          m.drawings_import_failed_names({ names: failed.join(", ") }),
        skippedImages > 0 &&
          m.drawings_import_skipped_images({ count: skippedImages }),
      ].filter(Boolean)
      toast.success(m.drawings_import_imported({ count: imported }), {
        id: toastId,
        description: notes.length > 0 ? notes.join(" ") : undefined,
      })
    },
    [queryClient],
  )
}
