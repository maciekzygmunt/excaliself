import {
  createContext,
  type DragEvent,
  type ReactNode,
  useCallback,
  useContext,
  useState,
} from "react"
import { useCanEditSpace } from "@/components/space-label"
import { isFileDrag } from "@/features/drawings/file-drop"
import { useImportDrawingFiles } from "@/features/drawings/import-files"
import { type Drawing, drawingsQueryOptions } from "@/features/drawings/queries"
import { updateDrawing } from "@/features/drawings/server"
import { type Folder, foldersQueryOptions } from "@/features/folders/queries"
import { updateFolder } from "@/features/folders/server"
import {
  patchById,
  useOptimisticListMutation,
} from "@/hooks/use-optimistic-list-mutation"
import { useMoveToSpaceDialog } from "../MoveToSpaceDialog"
import { canDrop, type DragItem, type DropTarget } from "./tree"

const sameTarget = (a: DropTarget | null, b: DropTarget) =>
  a !== null &&
  a.type === b.type &&
  a.space === b.space &&
  (a.type !== "folder" || b.type !== "folder" || a.id === b.id)

type Options = {
  drawings: Drawing[]
  foldersById: Map<string, Folder>
}

function useSidebarDnDValue({ drawings, foldersById }: Options) {
  const [dragItem, setDragItem] = useState<DragItem | null>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null)
  const { requestMoveToSpace } = useMoveToSpaceDialog()
  const importFiles = useImportDrawingFiles()
  const canEditSpace = useCanEditSpace()

  const moveDrawing = useOptimisticListMutation<
    Drawing,
    Parameters<typeof updateDrawing>[0]
  >({
    queryKey: drawingsQueryOptions().queryKey,
    mutationFn: updateDrawing,
    optimisticUpdate: (list, { data }) =>
      patchById(list, data.id, { folderId: data.updateData.folderId }),
  })

  const moveFolder = useOptimisticListMutation<
    Folder,
    Parameters<typeof updateFolder>[0]
  >({
    queryKey: foldersQueryOptions().queryKey,
    mutationFn: updateFolder,
    optimisticUpdate: (list, { data }) =>
      patchById(list, data.id, { parentId: data.parentId }),
  })

  const isAllowed = useCallback(
    (item: DragItem, target: DropTarget) =>
      canEditSpace(item.space) &&
      canEditSpace(target.space) &&
      canDrop(item, target, foldersById),
    [foldersById, canEditSpace],
  )

  const onDragStart = useCallback(
    (item: DragItem) => (e: DragEvent) => {
      setDragItem(item)
      e.dataTransfer.effectAllowed = "move"
      e.dataTransfer.setData("text/plain", item.id)
    },
    [],
  )

  const onDragEnd = useCallback(() => {
    setDragItem(null)
    setDropTarget(null)
  }, [])

  const onDragOver = useCallback(
    (target: DropTarget) => (e: DragEvent) => {
      // Dropped files become new drawings, so any space the member can edit
      // takes them.
      const fileDrop = !dragItem && isFileDrag(e) && canEditSpace(target.space)
      if (!fileDrop && (!dragItem || !isAllowed(dragItem, target))) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = fileDrop ? "copy" : "move"
      // dragover fires continuously; keep the old object so nothing re-renders.
      setDropTarget((prev) => (sameTarget(prev, target) ? prev : target))
    },
    [dragItem, isAllowed, canEditSpace],
  )

  const onDragLeave = useCallback(() => setDropTarget(null), [])

  const onDrop = useCallback(
    (target: DropTarget) => (e: DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const targetFolderId = target.type === "folder" ? target.id : null
      setDropTarget(null)

      if (!dragItem) {
        const files = [...e.dataTransfer.files]
        if (files.length > 0)
          void importFiles(files, {
            folderId: targetFolderId,
            space: target.space,
          })
        return
      }

      setDragItem(null)

      if (!isAllowed(dragItem, target)) return

      // Across spaces: never silent, always through the confirm.
      if (dragItem.space !== target.space) {
        const name =
          dragItem.type === "drawing"
            ? drawings.find((d) => d.id === dragItem.id)?.name
            : foldersById.get(dragItem.id)?.name
        requestMoveToSpace?.(dragItem, name ?? "", targetFolderId, target.space)
        return
      }

      if (dragItem.type === "folder") {
        moveFolder.mutate({
          data: { id: dragItem.id, parentId: targetFolderId },
        })
        return
      }

      const current = drawings.find((d) => d.id === dragItem.id)
      if (current?.folderId === targetFolderId) return
      moveDrawing.mutate({
        data: { id: dragItem.id, updateData: { folderId: targetFolderId } },
      })
    },
    [
      dragItem,
      drawings,
      foldersById,
      isAllowed,
      requestMoveToSpace,
      importFiles,
      moveDrawing,
      moveFolder,
    ],
  )

  return {
    dragItem,
    dropTarget,
    canDrop: isAllowed,
    onDragStart,
    onDragEnd,
    onDragOver,
    onDragLeave,
    onDrop,
  }
}

export type SidebarDnD = ReturnType<typeof useSidebarDnDValue>

const SidebarDnDContext = createContext<SidebarDnD | null>(null)

export function SidebarDnDProvider({
  drawings,
  foldersById,
  children,
}: Options & { children: ReactNode }) {
  const value = useSidebarDnDValue({ drawings, foldersById })
  return (
    <SidebarDnDContext.Provider value={value}>
      {children}
    </SidebarDnDContext.Provider>
  )
}

export function useSidebarDnD() {
  const ctx = useContext(SidebarDnDContext)
  if (!ctx)
    throw new Error("useSidebarDnD must be used inside SidebarDnDProvider")
  return ctx
}
