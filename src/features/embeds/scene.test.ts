// @vitest-environment jsdom
import type {
  ExcalidrawElement,
  ExcalidrawEmbeddableElement,
} from "@excalidraw/excalidraw/element/types"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { expect, test, vi } from "vitest"
import { readHtml, readLinks } from "./model"
import { followButton, saveEmbed } from "./scene"

function canvas() {
  let elements: ExcalidrawElement[] = []
  return {
    getSceneElementsIncludingDeleted: () => elements,
    getSceneElements: () => elements.filter((e) => !e.isDeleted),
    getSceneElementsMapIncludingDeleted: () =>
      new Map(elements.map((e) => [e.id, e])),
    getAppState: () => ({
      width: 980,
      height: 700,
      zoom: { value: 1 },
      scrollX: 0,
      scrollY: 0,
    }),
    updateScene: vi.fn((next: { elements?: ExcalidrawElement[] }) => {
      if (next.elements) elements = next.elements
    }),
    setViewport: vi.fn(),
  } as unknown as ExcalidrawImperativeAPI
}

test("edits preserve identity and geometry and reject a stale dialog", () => {
  const api = canvas()
  expect(saveEmbed(api, { html: "<p>First</p>" })).toBe(true)
  const original = api.getSceneElements()[0] as ExcalidrawEmbeddableElement
  expect(readHtml(original)).toBe("<p>First</p>")
  expect(saveEmbed(api, { url: "https://excaliself.com/" }, original)).toBe(
    true,
  )
  const site = api.getSceneElements()[0]
  expect(site).toMatchObject({
    type: "embeddable",
    link: "https://excaliself.com/",
    id: original.id,
    x: original.x,
    y: original.y,
  })
  expect(site.customData?.embedHtml).toBeUndefined()
  expect(saveEmbed(api, { html: "<p>Stale</p>" }, original)).toBe(false)
  expect(api.updateScene).toHaveBeenCalledTimes(2)
})
test("inserting again leaves space for each embed", () => {
  const api = canvas()
  for (let i = 0; i < 3; i++) saveEmbed(api, { html: "Hello" })
  const [a, b, c] = api.getSceneElements()
  expect(b.x).toBeGreaterThan(a.x + a.width)
  expect(c.x).toBeGreaterThan(b.x + b.width)
})

test("links are checked against the live drawing and never open websites", () => {
  const api = canvas()
  const html = '<button id="next">Next</button>'
  saveEmbed(api, { html: "Destination" })
  const target = api.getSceneElements()[0] as ExcalidrawEmbeddableElement
  const links = [{ button: "next", to: target.id }]
  saveEmbed(api, { html, links })
  const source = api.getSceneElements()[1] as ExcalidrawEmbeddableElement
  expect(readLinks(source)).toEqual(links)
  const before = api.getSceneElements()
  expect(followButton(api, source.id, "next", "old markup")).toBeUndefined()
  expect(followButton(api, source.id, "unlinked", html)).toBeUndefined()
  vi.stubGlobal("matchMedia", () => ({ matches: true }))
  try {
    expect(followButton(api, source.id, "next", html)).toBe("followed")
    expect(api.setViewport).toHaveBeenLastCalledWith(
      expect.objectContaining({ target, animation: false }),
    )
    expect(api.updateScene).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appState: expect.objectContaining({
          activeEmbeddable: { element: target, state: "active" },
        }),
      }),
    )
    expect(api.getSceneElements()).toEqual(before)
  } finally {
    vi.unstubAllGlobals()
  }
  saveEmbed(api, { url: "https://excaliself.com/" }, target)
  expect(followButton(api, source.id, "next", html)).toBe("missing")
  expect(saveEmbed(api, { html, links })).toBe(false)
  expect(api.setViewport).toHaveBeenCalledTimes(3)
  expect(saveEmbed(api, { url: "https://excaliself.com/" }, source)).toBe(true)
  expect(api.getSceneElements()[1].customData?.embedLinks).toBeUndefined()
})

test("a stale editor cannot overwrite another member's button changes", () => {
  const api = canvas()
  const html = "<button>One</button>"
  saveEmbed(api, { html })
  saveEmbed(api, { html: "Second" })
  const [source, target] =
    api.getSceneElements() as readonly ExcalidrawEmbeddableElement[]
  const links = [{ button: "@One", to: target.id }]
  expect(saveEmbed(api, { html, links }, source)).toBe(true)
  expect(saveEmbed(api, { html }, source)).toBe(false)
  expect(readLinks(api.getSceneElements()[0])).toEqual(links)
})
