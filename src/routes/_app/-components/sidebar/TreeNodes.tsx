import { useEffect, useEffectEvent, useRef, useState } from "react"
import type { LiveDrawing } from "@/features/collab/live"
import { DrawingItem } from "./DrawingItem"
import { FolderItem } from "./FolderItem"
import { type ActiveItem, type TreeNode, treeNodeKey } from "./tree"

/** A longer list leaves rows out until they are close to the screen. */
const LONG_LIST = 60
/** How many rows come in at once: more than fit in the pane. */
const GROUP = 40
/** Shift+Tab enters the tree at its end, faster than rows come in there. */
const LAST = 10

/**
 * Sibling rows of the tree. The open item goes only down the folders that
 * lead to it, so switching drawings leaves every other memoized row alone.
 *
 * A long list starts with its first rows, its last ones and those around
 * the open item. Gaps of the same height stand in for the rest until they are
 * near. A row that is in stays in, so it keeps its focus, its rename and its
 * open folders.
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
  // Ids, not positions: rows move as others are renamed, added and removed.
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        nodes.length > LONG_LIST
          ? nodes.slice(GROUP, -LAST).map(treeNodeKey)
          : [],
      ),
  )
  const bringIn = (ids: string[]) =>
    setLeftOut((leftOut) => {
      const rest = new Set(leftOut)
      for (const id of ids) rest.delete(id)
      return rest
    })

  // Set while rendering, so the server sends the open row and the sidebar can
  // scroll to it.
  const open = active
    ? nodes.findIndex((node) =>
        node.type === "folder"
          ? active.folderIds.has(node.folder.id)
          : node.drawing.id === active.id,
      )
    : -1
  if (open !== -1 && leftOut.has(treeNodeKey(nodes[open])))
    bringIn(
      nodes
        .slice(Math.max(0, open - GROUP / 2), open + GROUP / 2)
        .map(treeNodeKey),
    )

  const rows: (TreeNode | string[])[] = []
  for (const node of nodes) {
    const id = treeNodeKey(node)
    const last = rows.at(-1)
    if (!leftOut.has(id)) rows.push(node)
    else if (Array.isArray(last) && last.length < GROUP) last.push(id)
    else rows.push([id])
  }

  return rows.map((row) =>
    Array.isArray(row) ? (
      <Gap
        key={`gap-${row[0]}`}
        rows={row.length}
        onNear={() => bringIn(row)}
      />
    ) : row.type === "folder" ? (
      <FolderItem
        key={treeNodeKey(row)}
        folder={row.folder}
        childNodes={row.children}
        active={active?.folderIds.has(row.folder.id) ? active : null}
        live={live}
      />
    ) : (
      <DrawingItem
        key={treeNodeKey(row)}
        drawing={row.drawing}
        isActive={row.drawing.id === active?.id}
        live={live.get(row.drawing.id) ?? null}
      />
    ),
  )
}

/** As high as its rows: a line of their text and padding, or the touch size. */
function Gap({ rows, onNear }: { rows: number; onNear: () => void }) {
  const ref = useRef<HTMLLIElement>(null)
  const near = useEffectEvent(onNear)
  useEffect(() => {
    const gap = ref.current
    if (!gap) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) near()
      },
      // The margin only counts for the root, so that has to be the pane.
      {
        root: gap.closest('[data-sidebar="content"]'),
        rootMargin: "600px 0px",
      },
    )
    observer.observe(gap)
    return () => observer.disconnect()
  }, [])
  return (
    <li
      ref={ref}
      aria-hidden
      style={{ "--rows": rows } as React.CSSProperties}
      className="h-[calc(var(--rows)*(1lh+--spacing(3)))] text-[13px] pointer-coarse:h-[calc(var(--rows)*max(1lh+--spacing(3),--spacing(9.5)))]"
    />
  )
}
