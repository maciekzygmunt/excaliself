import { act, cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { TreeNodes } from "./TreeNodes"
import type { ActiveItem, Drawing, Folder, TreeNode } from "./tree"

// Only which rows are in matters here.
vi.mock("./DrawingItem", () => ({
  DrawingItem: ({ drawing }: { drawing: Drawing }) => (
    <li>
      <input aria-label={drawing.id} />
    </li>
  ),
}))
vi.mock("./FolderItem", () => ({
  FolderItem: ({ folder }: { folder: Folder }) => <li>{folder.id}</li>,
}))

/** Brings a gap close to the screen. */
const near = new Map<Element, () => void>()
beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        near.set(target, () =>
          this.callback(
            [{ isIntersecting: true } as IntersectionObserverEntry],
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
})

const drawings = (count: number, from = 0): TreeNode[] =>
  Array.from({ length: count }, (_, i) => ({
    type: "drawing",
    drawing: { id: `d${from + i}` } as Drawing,
  }))
const tree = (nodes: TreeNode[], active: ActiveItem | null = null) => (
  <TreeNodes nodes={nodes} active={active} live={new Map()} />
)
const open = (id: string, folderIds: string[] = []): ActiveItem => ({
  type: "drawing",
  id,
  folderIds: new Set(folderIds),
})
const list = ({ children }: { children: ReactNode }) => <ul>{children}</ul>

const gaps = () => [
  ...document.querySelectorAll<HTMLElement>("li[aria-hidden]"),
]
/** The rows in the list plus those the gaps make room for. */
const length = () =>
  gaps().reduce(
    (sum, gap) => sum + Number(gap.style.getPropertyValue("--rows")),
    document.querySelectorAll("li:not([aria-hidden])").length,
  )

test("a list of ordinary length has every row", () => {
  render(tree(drawings(60)), { wrapper: list })
  expect(screen.getAllByRole("textbox")).toHaveLength(60)
  expect(gaps()).toHaveLength(0)
})

test("a long list has its ends, and the rest as each gap comes near", () => {
  render(tree(drawings(500)), { wrapper: list })
  expect(screen.getByLabelText("d0")).toBeTruthy()
  expect(screen.getByLabelText("d499")).toBeTruthy()
  expect(screen.queryByLabelText("d40")).toBeNull()
  expect(length()).toBe(500)

  act(() => near.get(gaps()[0])?.())
  expect(screen.getByLabelText("d79")).toBeTruthy()
  expect(screen.queryByLabelText("d80")).toBeNull()
  expect(length()).toBe(500)

  while (gaps().length > 0) act(() => near.get(gaps()[0])?.())
  expect(
    screen.getAllByRole("textbox").map((row) => row.getAttribute("aria-label")),
  ).toEqual(drawings(500).map((_, i) => `d${i}`))
})

test("the server sends the open row and the folder it is in", () => {
  const html = renderToString(tree(drawings(500), open("d300")))
  expect(html).toContain('"d300"')
  expect(html).not.toContain('"d200"')

  const folders = Array.from(
    { length: 200 },
    (_, i): TreeNode => ({
      type: "folder",
      folder: { id: `f${i}` } as Folder,
      children: [],
    }),
  )
  expect(renderToString(tree(folders, open("d1", ["f120"])))).toContain(
    ">f120<",
  )
})

test("opening another drawing brings its row in at once", () => {
  const { rerender } = render(tree(drawings(500), open("d300")), {
    wrapper: list,
  })
  rerender(tree(drawings(500), open("d200")))
  expect(screen.getByLabelText("d200")).toBeTruthy()
  expect(screen.getByLabelText("d300")).toBeTruthy()
  expect(length()).toBe(500)
})

test("a row that is in stays the same element with its focus when it sorts into a gap", () => {
  const nodes = drawings(500)
  const { rerender } = render(tree(nodes), { wrapper: list })
  const row = screen.getByLabelText("d5")
  row.focus()
  rerender(
    tree([
      ...nodes.slice(0, 5),
      ...nodes.slice(6, 250),
      nodes[5],
      ...nodes.slice(250),
    ]),
  )
  expect(screen.getByLabelText("d5")).toBe(row)
  expect(length()).toBe(500)
})

test("a new row shows at once in a long list", () => {
  const nodes = drawings(500)
  const { rerender } = render(tree(nodes), { wrapper: list })
  rerender(tree([...nodes.slice(0, 3), ...drawings(1, 900), ...nodes.slice(3)]))
  expect(screen.getByLabelText("d900")).toBeTruthy()
  expect(length()).toBe(501)
})
