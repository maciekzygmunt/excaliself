import { toast } from "sonner"
import { fetchRoomFiles } from "@/features/collab/file-transport"
import { roomPathForDrawing } from "@/features/collab/room-url"
import { clientOnlyImport } from "@/lib/client-only-import"
import { mapPool } from "@/lib/map-pool"
import { m } from "@/paraglide/messages"
import { getDrawing } from "./server"

// Lazy: keeps Excalidraw out of the SSR bundle and the Home chunk
const loadExportFile = import.meta.env.SSR
  ? clientOnlyImport
  : () => import("./export-file")

/** Loads a drawing with its images as an `.excalidraw` file, without opening it. */
export async function fetchDrawingFile(id: string): Promise<File> {
  const [drawing, { toExcalidrawFile }] = await Promise.all([
    getDrawing({ data: id }),
    loadExportFile(),
  ])
  if (!drawing) throw new Error("Drawing not found")
  const files = await fetchRoomFiles(
    roomPathForDrawing(id),
    drawing.storedFileIds,
  )
  return toExcalidrawFile({ ...drawing, files })
}

/** Hands a file to the browser's download. */
export function downloadFile(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement("a")
  link.href = url
  link.download = file.name
  link.click()
  // Some browsers read the URL after click() returns
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** The "Export" menu action: downloads one drawing, or toasts why not. */
export async function exportDrawing(drawing: { id: string; name: string }) {
  try {
    downloadFile(await fetchDrawingFile(drawing.id))
  } catch {
    toast.error(m.drawings_export_failed({ name: drawing.name }), {
      description: m.drawings_export_failed_hint(),
    })
  }
}

/** File names made distinct, ignoring case: "Plan.excalidraw", "Plan (2).excalidraw". */
export function distinctFileNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((name) => {
    const dot = name.lastIndexOf(".")
    const [base, ext] =
      dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""]
    let unique = name
    for (let n = 2; used.has(unique.toLowerCase()); n++)
      unique = `${base} (${n})${ext}`
    used.add(unique.toLowerCase())
    return unique
  })
}

// One worker for the whole archive: fflate's own `zip` starts one per big file.
async function zipInWorker(entries: Record<string, Uint8Array<ArrayBuffer>>) {
  const worker = new Worker(new URL("./zip.worker.ts", import.meta.url), {
    type: "module",
  })
  try {
    return await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data)
      worker.onerror = reject
      worker.postMessage(
        entries,
        Object.values(entries).map((bytes) => bytes.buffer),
      )
    })
  } finally {
    worker.terminate()
  }
}

const FETCH_CONCURRENCY = 4

/**
 * The bulk "Export": one drawing downloads as a plain `.excalidraw` file,
 * more as a zip of them. Throws if any drawing fails.
 */
export async function exportDrawings(drawings: { id: string }[]) {
  const files = await mapPool(drawings, FETCH_CONCURRENCY, ({ id }) =>
    fetchDrawingFile(id),
  )
  if (files.length === 1) {
    downloadFile(files[0])
    return
  }
  const contents = await Promise.all(
    files.map(async (f) => new Uint8Array(await f.arrayBuffer())),
  )
  const names = distinctFileNames(files.map((f) => f.name))
  const bytes = await zipInWorker(
    Object.fromEntries(names.map((name, i) => [name, contents[i]])),
  )
  const date = new Date().toISOString().slice(0, 10)
  downloadFile(
    new File([bytes], `excaliself-${date}.zip`, { type: "application/zip" }),
  )
}
