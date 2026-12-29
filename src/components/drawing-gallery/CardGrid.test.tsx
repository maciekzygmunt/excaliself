import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, beforeAll, expect, test, vi } from "vitest"
import { CardGrid } from "./CardGrid"

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
})

// 4 columns, and rows of 184 + 16 px in a window that shows 4 of them.
const ROW = 200
let scrolled = 0
function layOut() {
  scrolled = 0
  vi.stubGlobal("innerHeight", 800)
  vi.spyOn(window, "getComputedStyle").mockReturnValue({
    height: "184px",
    rowGap: "16px",
    gridTemplateColumns: "180px 180px 180px 180px",
  } as CSSStyleDeclaration)
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, -scrolled, 800, 0),
  )
}

const scrollToRow = (row: number) => {
  scrolled = row * ROW
  act(() => void document.dispatchEvent(new Event("scroll")))
}

const idsUpTo = (count: number) =>
  Array.from({ length: count }, (_, i) => `d${i}`)

const grid = (ids: string[]) => (
  <CardGrid
    ids={ids}
    renderCard={(index) => (
      <button key={ids[index]} type="button" data-motion-id={ids[index]} />
    )}
  />
)

const cards = () => [
  ...document.querySelectorAll<HTMLElement>("[data-motion-id]"),
]
const mountedRows = () => [
  ...new Set(
    cards().map((card) =>
      Math.floor(Number(card.dataset.motionId?.slice(1)) / 4),
    ),
  ),
]
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** Where every row starts, from the cards and boxes above it. */
function rowTops() {
  const tops = new Map<number, number>()
  let top = 0
  for (const child of document.querySelector("[data-motion-id]")?.parentElement
    ?.children ?? []) {
    const { motionId } = (child as HTMLElement).dataset
    const index = Number(motionId?.slice(1))
    if (!motionId)
      top += Number.parseFloat((child as HTMLElement).style.height) + 16
    else if (index % 4 === 0) {
      tops.set(index / 4, top)
      top += ROW
    }
  }
  return tops
}

test("a long grid mounts the rows near the viewport, each in its own place", () => {
  layOut()
  render(grid(idsUpTo(400)))
  expect(mountedRows()).toEqual([...range(0, 8), 99])

  scrollToRow(50)
  expect(mountedRows()).toEqual([0, ...range(46, 58), 99])
  for (const [row, top] of rowTops()) expect(top).toBe(row * ROW)
})

test("a card in use stays, with the rows around it, and keeps its focus", () => {
  layOut()
  const { rerender } = render(grid(idsUpTo(400)))
  scrollToRow(20)
  const card = cards().find(({ dataset }) => dataset.motionId === "d90")
  act(() => card?.focus())

  scrollToRow(70)
  expect(mountedRows()).toEqual([0, ...range(21, 23), ...range(66, 78), 99])
  expect(document.activeElement).toBe(card)
  // Back over it. A browser takes the focus of a card moved in the page.
  const moves = new MutationObserver(() => {})
  moves.observe(document.body, { childList: true, subtree: true })
  scrollToRow(10)
  const removed = moves.takeRecords().flatMap((r) => [...r.removedNodes])
  expect(removed.length).toBeGreaterThan(0)
  expect(removed).not.toContain(card)

  // The motion of a removed card counts on the same rows.
  scrollToRow(70)
  const before = cards().length
  rerender(grid(idsUpTo(400).filter((id) => id !== "d90")))
  expect(cards()).toHaveLength(before - 1)
})

test("a pointer on a card keeps it too", () => {
  layOut()
  render(grid(idsUpTo(400)))
  fireEvent.pointerDown(cards()[13])
  scrollToRow(50)
  expect(mountedRows().slice(0, 4)).toEqual([0, 2, 3, 4])
})

test("before it is measured, a long grid holds the place of the cards it leaves out", () => {
  render(grid(idsUpTo(100)))
  expect(cards()).toHaveLength(60)
  expect(document.querySelectorAll("i")).toHaveLength(40)

  const first = cards()[0]
  layOut()
  act(() => void window.dispatchEvent(new Event("resize")))
  expect(document.querySelectorAll("i")).toHaveLength(0)
  expect(cards()[0]).toBe(first)
})

test("a short grid mounts every card and nothing else", () => {
  layOut()
  render(grid(idsUpTo(60)))
  scrollToRow(12)
  expect(cards()).toHaveLength(60)
  expect(cards()[0].parentElement?.children).toHaveLength(60)
})
