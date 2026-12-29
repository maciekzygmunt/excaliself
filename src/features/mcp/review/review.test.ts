// @vitest-environment node
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { beforeAll, expect, test } from "vitest"
import { embedFields } from "@/features/embeds/model"
import { type Review, reviewScene } from "./review"

// Previews are drawn in a worker, so reading their pixels loads resvg here.
const require = createRequire(import.meta.url)
const { initWasm, Resvg } = require("@resvg/resvg-wasm")
beforeAll(() =>
  initWasm(readFile(require.resolve("@resvg/resvg-wasm/index_bg.wasm"))),
)

const base = {
  refOf: (id: string) => id,
  backgroundColor: "#ffffff",
}
const bar = {
  id: "bar",
  type: "rectangle",
  x: 0,
  y: 0,
  width: 400,
  height: 40,
  angle: Math.PI / 2,
}

test("preview includes both ends of a rotated shape", async () => {
  const result = await reviewScene({ ...base, elements: [bar] })
  expect(result.image).toMatchObject({ width: 160, height: 880 })
})

test("an empty deletion crop shows the background where the shape used to be", async () => {
  const result = await reviewScene({
    ...base,
    elements: [{ ...bar, id: "far", x: 4000 }],
    before: new Map([[bar.id, bar]]),
    focus: new Set([bar.id]),
    view: "changes",
  })
  expect(result.png).toBeTruthy()
  expect(result.image).toMatchObject({ width: 560, height: 1280 })
})

test("an edit requests only live images in its padded crop", async () => {
  const shape = { ...bar, angle: 0 }
  const image = (id: string, x: number) => ({
    id,
    fileId: id,
    type: "image",
    x,
    y: 0,
    width: 10,
    height: 10,
  })
  const nearby = image("nearby", 450)
  // 400 wide + 120 of context + 50 of rendering margin.
  const margin = image("margin", 550)
  const distant = image("distant", 4000)
  const removed = { ...image("removed", 420), isDeleted: true }
  const requests: unknown[][] = []
  const input = {
    ...base,
    elements: [shape, nearby, margin, distant, removed],
    focus: new Set([shape.id]),
    loadFiles: async (images: readonly Record<string, unknown>[]) => {
      requests.push(images.map((element) => element.fileId))
      return new Map()
    },
  }
  const crop = await reviewScene({ ...input, view: "changes" })
  expect(requests).toEqual([["nearby", "margin"]])
  expect(crop.notes).toEqual([expect.stringContaining("nearby (image)")])
  await reviewScene({ ...input, view: "all" })
  expect(requests[1]).toEqual(["nearby", "margin", "distant"])
  await reviewScene({ ...input, elements: [shape, distant] })
  expect(requests).toHaveLength(2)
})

test("a long word reports overflow but cannot paint beyond its screen", async () => {
  const screen = {
    id: "screen",
    type: "embeddable",
    x: 0,
    y: 0,
    width: 320,
    height: 100,
    ...embedFields({ html: "W".repeat(90) }),
  }
  const { png, image, issues } = await reviewScene({
    ...base,
    elements: [screen],
  })
  expect(issues[0]?.kind).toBe("screen-overflow")
  const { pixels, width, height } = readPixels({ png, image })
  for (let y = 0; y < height; y++) {
    const rowEnd = (y + 1) * width * 4
    expect(
      pixels.subarray(rowEnd - 32 * 4, rowEnd).every((byte) => byte === 255),
    ).toBe(true)
  }
})

test("mixed website and HTML screens paint in the reported order", async () => {
  const box = {
    type: "embeddable",
    x: 0,
    y: 0,
    width: 320,
    height: 100,
    roughness: 0,
  }
  const web = {
    ...box,
    id: "web",
    ...embedFields({ url: "https://example.org" }),
    backgroundColor: "#ff0000",
    fillStyle: "solid",
  }
  const html = {
    ...box,
    id: "html",
    ...embedFields({ html: "<h1>Title</h1>" }),
  }
  for (const [bottom, top] of [
    [web, html],
    [html, web],
  ]) {
    const result = await reviewScene({ ...base, elements: [bottom, top] })
    expect(result.issues[0]).toMatchObject({
      kind: "hidden-under-screen",
      elements: [bottom.id, top.id],
    })
    const { pixels, width } = readPixels(result)
    // Inside both boxes, below the label.
    const offset = (200 * width + 100) * 4
    expect([...pixels.subarray(offset, offset + 3)]).toEqual(
      top === html ? [255, 255, 255] : [255, 0, 0],
    )
  }
})

test("an empty imported stroke cannot spoil the preview or its deletion crop", async () => {
  const empty = { id: "empty", type: "freedraw", points: [], x: 4000, y: 0 }
  const live = await reviewScene({ ...base, elements: [bar, empty] })
  expect(live.image).toMatchObject({ width: 160, height: 880, scale: 2 })
  const removed = await reviewScene({
    ...base,
    elements: [bar],
    before: new Map([[empty.id, empty]]),
    focus: new Set([empty.id]),
    view: "changes",
  })
  expect(removed.image).toEqual(live.image)
})

test("counts both omitted overlaps and later screen issues", async () => {
  const boxes = Array.from({ length: 8 }, (_, i) => ({
    ...bar,
    id: String(i),
    angle: 0,
  }))
  const screen = {
    id: "screen",
    type: "embeddable",
    x: 500,
    y: 0,
    width: 320,
    height: 100,
    ...embedFields({ html: "W".repeat(90) }),
  }
  const { issues, moreIssues } = await reviewScene({
    ...base,
    elements: [...boxes, screen],
  })
  expect(issues).toHaveLength(20)
  expect(issues.every((issue) => issue.kind === "overlap")).toBe(true)
  // 28 coincident pairs and one overflowing screen.
  expect(moreIssues).toBe(9)
})

function readPixels({ png, image }: Pick<Review, "png" | "image">) {
  if (!image || !png) throw new Error("Missing screen preview")
  const { width, height } = image
  const renderer = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><image href="data:image/png;base64,${png.toString("base64")}" width="${width}" height="${height}"/></svg>`,
  )
  const bitmap = renderer.render()
  try {
    const pixels: Uint8Array = bitmap.pixels
    return { pixels, width, height }
  } finally {
    bitmap.free()
    renderer.free()
  }
}
