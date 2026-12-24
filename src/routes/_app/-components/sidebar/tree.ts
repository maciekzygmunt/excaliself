import type { Drawing } from "@/features/drawings/queries"
import type { Folder } from "@/features/folders/queries"
import { PRIVATE_SPACE, type Space } from "@/features/spaces/space-ids"

export type { Drawing, Folder }

export type TreeNode =
  | { type: "folder"; folder: Folder; children: TreeNode[] }
  | { type: "drawing"; drawing: Drawing }

const compareNodes = (a: TreeNode, b: TreeNode) => {
  if (a.type !== b.type) return a.type === "folder" ? -1 : 1
  const nameA = a.type === "folder" ? a.folder.name : a.drawing.name
  const nameB = b.type === "folder" ? b.folder.name : b.drawing.name
  return nameA.localeCompare(nameB)
}

export function buildTree(folders: Folder[], drawings: Drawing[]): TreeNode[] {
  const nodesById = new Map<string, TreeNode & { type: "folder" }>()
  for (const folder of folders) {
    nodesById.set(folder.id, { type: "folder", folder, children: [] })
  }

  const root: TreeNode[] = []

  for (const folder of folders) {
    const node = nodesById.get(folder.id)
    if (!node) continue
    const parent = folder.parentId ? nodesById.get(folder.parentId) : null
    if (parent) parent.children.push(node)
    else root.push(node)
  }

  for (const drawing of drawings) {
    const node: TreeNode = { type: "drawing", drawing }
    const parent = drawing.folderId ? nodesById.get(drawing.folderId) : null
    if (parent) parent.children.push(node)
    else root.push(node)
  }

  const sortRecursive = (nodes: TreeNode[]) => {
    nodes.sort(compareNodes)
    for (const node of nodes) {
      if (node.type === "folder") sortRecursive(node.children)
    }
  }
  sortRecursive(root)

  return root
}

export function isDescendantFolder(
  folderId: string,
  candidateAncestorId: string | null,
  foldersById: Map<string, Folder>,
): boolean {
  let id = candidateAncestorId
  while (id) {
    if (id === folderId) return true
    id = foldersById.get(id)?.parentId ?? null
  }
  return false
}

export function treeNodeKey(node: TreeNode): string {
  return node.type === "folder" ? node.folder.id : node.drawing.id
}

/** The open drawing or folder page, and every folder on its path. */
export type ActiveItem = {
  type: "drawing" | "folder"
  id: string
  /** For a folder page, the folder itself too. */
  folderIds: ReadonlySet<string>
}

/** `id` as the open item; null when it is in neither list. */
export function findActiveItem(
  id: string | undefined,
  drawings: Drawing[],
  folders: Folder[],
): ActiveItem | null {
  if (!id) return null
  const drawing = drawings.find((d) => d.id === id)
  const parentOf = new Map(folders.map((f) => [f.id, f.parentId]))
  if (!drawing && !parentOf.has(id)) return null
  const folderIds = new Set<string>()
  let folderId = drawing ? drawing.folderId : id
  while (folderId && !folderIds.has(folderId)) {
    folderIds.add(folderId)
    folderId = parentOf.get(folderId) ?? null
  }
  return { type: drawing ? "drawing" : "folder", id, folderIds }
}

export type DragItem = { type: "drawing" | "folder"; id: string; space: Space }
export type DropTarget =
  | { type: "root"; space: Space }
  | { type: "folder"; id: string; space: Space }

/**
 * The drop rule. Across spaces, into any shared space, never back to
 * Private. A folder can't go into itself or its own subtree.
 */
export function canDrop(
  item: DragItem,
  target: DropTarget,
  foldersById: Map<string, Folder>,
) {
  if (item.space !== target.space && target.space === PRIVATE_SPACE)
    return false
  if (target.type === "folder" && item.type === "folder") {
    if (item.id === target.id) return false
    if (isDescendantFolder(item.id, target.id, foldersById)) return false
  }
  return true
}
