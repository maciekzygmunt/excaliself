import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { ListMotion, markListChange } from "./list-motion"

type Played = { target: Element; keyframes: PropertyIndexedKeyframes }
let played: Played[] = []
let finish: (() => void)[] = []

// A column of rows, 100 px each, with animations that wait for `finish`.
beforeEach(() => {
  vi.useFakeTimers()
  played = []
  finish = []
  vi.spyOn(Element.prototype, "animate").mockImplementation(function (
    this: Element,
    keyframes,
  ) {
    played.push({
      target: this,
      keyframes: keyframes as PropertyIndexedKeyframes,
    })
    const animation = {
      onfinish: null as (() => void) | null,
      cancel: vi.fn(),
    }
    finish.push(() => animation.onfinish?.())
    return animation as unknown as Animation
  })
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const slot = [...document.querySelectorAll("[data-motion-id]")].indexOf(
        this,
      )
      return new DOMRect(0, Math.max(slot, 0) * 100, 200, 90)
    },
  )
})

afterEach(() => {
  vi.runAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  cleanup()
})

function renderList(first: string[]) {
  const ui = (ids: string[]) => (
    <ListMotion ids={ids}>
      {ids.map((id) => (
        // jsdom has no default opacity.
        <div key={id} data-motion-id={id} style={{ opacity: 1 }}>
          <button type="button">{id}</button>
        </div>
      ))}
    </ListMotion>
  )
  const { rerender } = render(ui(first))
  return (ids: string[]) => rerender(ui(ids))
}

const buttons = () => screen.queryAllByRole("button").map((b) => b.textContent)
const slidOf = (id: string) =>
  played.find(
    ({ target, keyframes }) =>
      target.getAttribute("data-motion-id") === id && keyframes.translate,
  )?.keyframes.translate

test("a removed item leaves at once; only an inert copy fades, and the rest slide", () => {
  const show = renderList(["a", "b", "c"])
  markListChange(["b"])
  show(["a", "c"])

  expect(buttons()).toEqual(["a", "c"])
  const copy = document.querySelector("[inert]")
  expect(copy?.textContent).toBe("b")
  expect(slidOf("c")).toEqual(["0px 100px", "0px 0px"])
  expect(slidOf("a")).toBeUndefined()

  act(() => {
    for (const end of finish) end()
  })
  expect(copy?.isConnected).toBe(false)
})

test("an item that comes back in the middle replaces its copy", () => {
  const show = renderList(["a", "b", "c"])
  markListChange(["b"])
  show(["a", "c"])
  markListChange(["b"])
  show(["a", "b", "c"])

  expect(buttons()).toEqual(["a", "b", "c"])
  expect(document.querySelector("[inert]")).toBeNull()
})

test("changes the person didn't make are still, and end running motion", () => {
  const show = renderList(["a", "b", "c"])
  show(["a", "c"])
  show(["c", "a", "d"])
  expect(played).toEqual([])

  markListChange(["a"])
  show(["c", "d"])
  expect(document.querySelector("[inert]")).not.toBeNull()
  const soFar = played.length
  show(["d", "c"])
  expect(document.querySelector("[inert]")).toBeNull()
  expect(played).toHaveLength(soFar)
})

test("an item that scrolling mounted slides too", () => {
  const list = (ids: string[], mounted: string[]) => (
    <ListMotion ids={ids}>
      {mounted.map((id) => (
        <div key={id} data-motion-id={id} style={{ opacity: 1 }} />
      ))}
    </ListMotion>
  )
  const { rerender } = render(list(["a", "b", "c"], ["a"]))
  rerender(list(["a", "b", "c"], ["a", "b", "c"]))
  markListChange(["b"])
  rerender(list(["a", "c"], ["a", "c"]))
  expect(slidOf("c")).toEqual(["0px 100px", "0px 0px"])
})

test("a mark that nothing used does not animate a later change", () => {
  const show = renderList(["a", "b"])
  markListChange(["b"])
  vi.advanceTimersByTime(1000)
  show(["a"])
  expect(played).toEqual([])
})

test("with reduced motion, items only fade", () => {
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: true,
  } as MediaQueryList)
  const show = renderList(["a", "b", "c"])
  markListChange(["b"])
  show(["a", "c"])
  markListChange(["b"])
  show(["a", "b", "c"])

  expect(played.length).toBeGreaterThan(0)
  for (const { keyframes } of played)
    expect(Object.keys(keyframes)).toEqual(["opacity"])
})

test("the focus of a removed item goes to the one that takes its place", () => {
  const show = renderList(["a", "b", "c"])
  screen.getByRole("button", { name: "b" }).focus()
  markListChange(["b"])
  show(["a", "c"])
  expect(document.activeElement?.textContent).toBe("c")

  markListChange(["c"])
  show(["a"])
  expect(document.activeElement?.textContent).toBe("a")
})
