import type { LiveDrawing } from "@/features/collab/live"
import { DrawingItem } from "./DrawingItem"
import { FolderItem } from "./FolderItem"
import { type ActiveItem, type TreeNode, treeNodeKey } from "./tree"

/**
 * Sibling rows of the tree. The open item goes only down the folders that
 * lead to it, so switching drawings leaves every other memoized row alone.
 */
export function TreeNodes({
  nodes,
  active,
  live,
}: {
  nodes: TreeNode[]
  /** Null when the open item isn't in here. */
  active: ActiveItem | null
  live: ReadonlyMap<string, LiveDrawing>
}) {
  return nodes.map((node) =>
    node.type === "folder" ? (
      <FolderItem
        key={treeNodeKey(node)}
        folder={node.folder}
        childNodes={node.children}
        active={active?.folderIds.has(node.folder.id) ? active : null}
        live={live}
      />
    ) : (
      <DrawingItem
        key={treeNodeKey(node)}
        drawing={node.drawing}
        isActive={node.drawing.id === active?.id}
        live={live.get(node.drawing.id) ?? null}
      />
    ),
  )
}
