import { useNavigate } from "@tanstack/react-router"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import { flushSync } from "react-dom"
import type { LiveDrawing } from "@/features/collab/live"
import { DrawingItem } from "./DrawingItem"
import { FolderItem } from "./FolderItem"
import { type ActiveItem, type TreeNode, treeNodeKey } from "./tree"
import { useSidebarDnDHandlers } from "./use-sidebar-dnd"

/** Up to this many siblings are all full rows. */
const PLAIN_LIMIT = 300
/** A longer list starts with this many: more than fit in the pane. */
const FIRST = 40
/** Light rows become full ones in groups of this many. */
const GROUP = 20

/**
 * Sibling rows of the tree. The open item goes only down the folders that
 * lead to it, so switching drawings leaves every other memoized row alone.
 *
 * A full row costs a lot more than its name: a menu, a rename, drag and drop.
 * In a long list only the first rows, the last (where Shift+Tab comes in) and
 * those around the open item start with them. The rest are links of the same height until they are near the screen.
 * A full row stays one, so it keeps its focus, rename and open folders.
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
  const [light, setLight] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        nodes.length > PLAIN_LIMIT
          ? nodes.slice(FIRST, -1).map(treeNodeKey)
          : [],
      ),
  )
  const fillIn = (nodes: TreeNode[]) =>
    setLight((light) => {
      const rest = new Set(light)
      for (const node of nodes) rest.delete(treeNodeKey(node))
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
  if (open !== -1 && light.has(treeNodeKey(nodes[open])))
    fillIn(nodes.slice(Math.max(0, open - FIRST / 2), open + FIRST / 2))

  const rows: (TreeNode | TreeNode[])[] = []
  for (const node of nodes) {
    const last = rows.at(-1)
    if (!light.has(treeNodeKey(node))) rows.push(node)
    else if (Array.isArray(last) && last.length < GROUP) last.push(node)
    else rows.push([node])
  }

  return rows.map((row) =>
    Array.isArray(row) ? (
      <LightRows
        key={`light-${treeNodeKey(row[0])}`}
        nodes={row}
        onNear={() => fillIn(row)}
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

/**
 * Rows far from the screen: a link with the name. The browser's find, screen
 * readers, Tab and the scrollbar work as with full rows, and so do a click or
 * a drop that comes before they are filled in.
 */
function LightRows({
  nodes,
  onNear,
}: {
  nodes: TreeNode[]
  onNear: () => void
}) {
  const firstRow = useRef<HTMLLIElement>(null)
  const lastRow = useRef<HTMLLIElement>(null)
  const navigate = useNavigate()
  const { onDragOver, onDragLeave, onDrop } = useSidebarDnDHandlers()

  const fillIn = useEffectEvent(() => {
    const focused = document.activeElement?.closest("li")
    const list = focused?.parentElement
    const href = focused?.querySelector("a")?.getAttribute("href")
    if (!list || !focused.matches(".tree-light-row")) return onNear()
    // The full row takes over the focus of its light one.
    flushSync(onNear)
    if (!focused.isConnected)
      list
        .querySelector<HTMLElement>(`:scope > li a[href="${href}"]`)
        ?.focus({ preventScroll: true })
  })

  const lastId = treeNodeKey(nodes[nodes.length - 1])
  // biome-ignore lint/correctness/useExhaustiveDependencies: lastId marks a new last row
  useEffect(() => {
    if (!firstRow.current) return
    if (typeof IntersectionObserver === "undefined") return fillIn()
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) fillIn()
      },
      {
        // The margin only counts for the root, so that has to be the pane.
        root: firstRow.current.closest('[data-sidebar="content"]'),
        // More than a group is high, so none is on screen between its ends.
        rootMargin: "800px 0px",
      },
    )
    observer.observe(firstRow.current)
    if (lastRow.current) observer.observe(lastRow.current)
    return () => observer.disconnect()
  }, [lastId])

  return nodes.map((node, i) => {
    const id = treeNodeKey(node)
    const to = node.type === "folder" ? "/folder/$id" : "/draw/$id"
    const target =
      node.type === "folder" &&
      ({ type: "folder", id, space: node.folder.space } as const)
    return (
      <li
        key={id}
        ref={i === 0 ? firstRow : i === nodes.length - 1 ? lastRow : undefined}
        className="tree-light-row"
        {...(target && {
          onDragOver: onDragOver(target),
          onDragLeave,
          onDrop: onDrop(target),
        })}
      >
        <a
          href={to.replace("$id", id)}
          draggable={false}
          onClick={(e) => {
            // A new tab or window is the browser's to open.
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
            e.preventDefault()
            navigate({ to, params: { id } })
          }}
        >
          {node.type === "folder" ? node.folder.name : node.drawing.name}
        </a>
      </li>
    )
  })
}
