import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
} from "@testing-library/react"
import type { ReactNode } from "react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { TreeNodes } from "./TreeNodes"
import type { ActiveItem, Drawing, Folder, TreeNode } from "./tree"

const navigate = vi.fn()
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }))
const drop = vi.fn()
vi.mock("./use-sidebar-dnd", () => ({
  useSidebarDnDHandlers: () => ({
    onDragOver: () => () => {},
    onDragLeave: () => {},
    onDrop: (target: unknown) => () => drop(target),
  }),
}))
// Full rows. Only which rows are full matters here.
vi.mock("./DrawingItem", () => ({
  DrawingItem: ({ drawing }: { drawing: Drawing }) => (
    <li data-full>
      <a href={`/draw/${drawing.id}`}>{drawing.name}</a>
    </li>
  ),
}))
vi.mock("./FolderItem", () => ({
  FolderItem: ({ folder }: { folder: Folder }) => (
    <li data-full>
      <a href={`/folder/${folder.id}`}>{folder.name}</a>
    </li>
  ),
}))

/** Brings an observed row close to the screen. */
const near = new Map<Element, () => void>()
beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        near.set(target, () =>
          this.callback(
            [{ isIntersecting: true, target } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          ),
        )
      }
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  near.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const drawing = (id: string): TreeNode => ({
  type: "drawing",
  drawing: { id, name: `Drawing ${id}` } as Drawing,
})
const folder = (id: string): TreeNode => ({
  type: "folder",
  folder: { id, name: `Folder ${id}`, space: "team" } as Folder,
  children: [],
})
const drawings = (count: number) =>
  Array.from({ length: count }, (_, i) => drawing(`d${i}`))
const open = (id: string, folderIds: string[] = []): ActiveItem => ({
  type: "drawing",
  id,
  folderIds: new Set(folderIds),
})
const tree = (nodes: TreeNode[], active: ActiveItem | null = null) => (
  <TreeNodes nodes={nodes} active={active} live={new Map()} />
)
const list = ({ children }: { children: ReactNode }) => <ul>{children}</ul>

const nameOf = (node: TreeNode) =>
  node.type === "folder" ? node.folder.name : node.drawing.name
const rows = () => [...document.querySelectorAll("li")]
const names = () => rows().map((row) => row.textContent)
const fullRows = () => [...document.querySelectorAll("[data-full]")]
const link = (name: string) => screen.getByText(name)
const isFull = (name: string) => link(name).closest("[data-full]") !== null
/** Fills in the first group of light rows. */
const fillNext = () =>
  act(() =>
    near.get(document.querySelector("li:not([data-full])") as Element)?.(),
  )

test("a list of ordinary length has only full rows", () => {
  render(tree(drawings(300)), { wrapper: list })
  expect(fullRows()).toHaveLength(300)
  expect(near.size).toBe(0)
})

test("a long list links every item, and fills in the rows that come near", () => {
  const nodes = drawings(500)
  render(tree(nodes), { wrapper: list })
  expect(names()).toEqual(nodes.map(nameOf))
  expect(fullRows()).toHaveLength(41)

  fillNext()
  expect(isFull("Drawing d59")).toBe(true)
  expect(isFull("Drawing d60")).toBe(false)
  expect(names()).toEqual(nodes.map(nameOf))
})

test("without IntersectionObserver every row is full", () => {
  vi.stubGlobal("IntersectionObserver", undefined)
  render(tree(drawings(500)), { wrapper: list })
  expect(fullRows()).toHaveLength(500)
})

test("the server sends the open row, or the folder it is in, as a full one", () => {
  expect(renderToString(tree(drawings(500), open("d300")))).toMatch(
    /<li data-full="true"><a href="\/draw\/d300">/,
  )
  const folders = Array.from({ length: 400 }, (_, i) => folder(`f${i}`))
  expect(renderToString(tree(folders, open("d1", ["f220"])))).toMatch(
    /<li data-full="true"><a href="\/folder\/f220">/,
  )
})

test("a light row opens its page in the app, and its full row takes over its focus", () => {
  render(tree([...drawings(400), folder("f1"), drawing("last")]), {
    wrapper: list,
  })
  const row = link("Drawing d45")
  act(() => row.focus())
  fireEvent.click(row)
  expect(navigate).toHaveBeenCalledWith({
    to: "/draw/$id",
    params: { id: "d45" },
  })
  // A new tab is the browser's to open.
  const newTab = createEvent.click(row, { metaKey: true })
  row.closest("ul")?.addEventListener("click", (e) => {
    expect(e.defaultPrevented).toBe(false)
    e.preventDefault()
  })
  fireEvent(row, newTab)
  expect(navigate).toHaveBeenCalledTimes(1)

  fillNext()
  expect(isFull("Drawing d45")).toBe(true)
  expect(document.activeElement).toBe(link("Drawing d45"))
})

test("a drop on a light folder goes into it", () => {
  render(tree([...drawings(400), folder("f1"), drawing("last")]), {
    wrapper: list,
  })
  fireEvent.drop(link("Folder f1"))
  expect(drop).toHaveBeenCalledWith({ type: "folder", id: "f1", space: "team" })
})

test("whatever happens to a long list, it has the items of a plain one, and full rows stay", () => {
  // A fixed seed, so a failure repeats.
  let seed = 7
  const pick = (count: number) => {
    seed = (seed * 48271) % 2147483647
    return seed % count
  }
  let nodes = drawings(600)
  let active: ActiveItem | null = null
  const { rerender } = render(tree(nodes), { wrapper: list })
  for (let step = 0; step < 60; step++) {
    const before = new Map(fullRows().map((row) => [row.textContent, row]))
    const at = pick(nodes.length)
    const action = pick(5)
    const others = nodes.filter((_, i) => i !== at)
    const insert = (list: TreeNode[], i: number, node: TreeNode) => [
      ...list.slice(0, i),
      node,
      ...list.slice(i),
    ]
    if (action === 0) nodes = others
    if (action === 1) nodes = insert(nodes, at, drawing(`new${step}`))
    // A rename sorts it elsewhere.
    if (action === 2) nodes = insert(others, pick(nodes.length), nodes[at])
    if (action === 3) {
      const node = nodes[at]
      active = node.type === "drawing" ? open(node.drawing.id) : null
    }
    if (action === 4) fillNext()
    rerender(tree(nodes, active))

    expect(names()).toEqual(nodes.map(nameOf))
    for (const row of rows()) {
      const same = before.get(row.textContent)
      if (same) expect(row).toBe(same)
    }
    if (action === 1) expect(isFull(`Drawing new${step}`)).toBe(true)
    if (action === 3) expect(isFull(nameOf(nodes[at]))).toBe(true)
  }
  expect(fullRows().length).toBeLessThan(nodes.length)
})
