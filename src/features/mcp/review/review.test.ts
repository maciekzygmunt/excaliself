// @vitest-environment node
import { createRequire } from "node:module"
import { expect, test } from "vitest"
import { embedFields } from "@/features/embeds/model"
import { reviewScene } from "./review"

const base = {
  files: new Map(),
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
  const { Resvg } = createRequire(import.meta.url)("@resvg/resvg-wasm")
  if (!image || !png) throw new Error("Missing screen preview")
  const { width, height } = image
  const renderer = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><image href="data:image/png;base64,${png.toString("base64")}" width="${width}" height="${height}"/></svg>`,
  )
  const bitmap = renderer.render()
  try {
    const pixels: Uint8Array = bitmap.pixels
    for (let y = 0; y < height; y++) {
      const rowEnd = (y + 1) * width * 4
      expect(
        pixels.subarray(rowEnd - 32 * 4, rowEnd).every((byte) => byte === 255),
      ).toBe(true)
    }
  } finally {
    bitmap.free()
    renderer.free()
  }
})
