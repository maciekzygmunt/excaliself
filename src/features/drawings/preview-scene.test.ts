// @vitest-environment jsdom
import { expect, test } from "vitest"
import { renderPreview } from "./preview"
import { previewScene } from "./preview-scene"

const base = {
  x: 0,
  y: 0,
  width: 200,
  height: 100,
  angle: 0,
  strokeWidth: 2,
  roughness: 0,
  seed: 1,
  version: 1,
  fillStyle: "hachure",
  backgroundColor: "#ffc9c9",
  groupIds: [],
}

const POINTS = [
  [0, 0],
  [60, 90],
  [140, -30],
  [200, 60],
  [230, 200],
]

test("arrow labels go where Excalidraw's export puts them, not where they were stored", async () => {
  // Excalidraw needs a 2d context, Path2D, and FontFace; jsdom has none.
  HTMLCanvasElement.prototype.getContext = (() => ({
    measureText: () => ({ width: 0 }),
  })) as never
  Object.assign(globalThis, {
    Path2D: class {},
    FontFace: class {
      constructor(public family: string) {}
    },
  })
  const { exportScene } = await import("@excalidraw/excalidraw")
  const elbow = [
    [0, 0],
    [100, 0],
    [100, 80],
    [200, 80],
  ]
  const arrows = [
    { points: POINTS.slice(0, 2) },
    { points: POINTS.slice(0, 3) },
    { points: POINTS.slice(0, 4), roundness: { type: 2 } },
    { points: POINTS, roundness: { type: 2 }, angle: 0.6 },
    { points: POINTS.slice(0, 4), roundness: { type: 2 }, labelPosition: 0.2 },
    { points: POINTS.slice(0, 3), labelPosition: 0.8, angle: 0.6 },
    { points: elbow, elbowed: true },
    { points: elbow, elbowed: true, labelPosition: 0.3 },
  ]
  for (const { labelPosition = null, ...arrow } of arrows) {
    const elements = [
      {
        ...base,
        id: "arrow",
        type: "arrow",
        width: 230,
        height: 230,
        boundElements: [{ id: "label", type: "text" }],
        ...arrow,
      },
      {
        ...base,
        id: "label",
        type: "text",
        x: 900,
        y: 900,
        width: 40,
        height: 25,
        text: "yes",
        originalText: "yes",
        containerId: "arrow",
        fontSize: 20,
        fontFamily: 5,
        lineHeight: 1.25,
        textAlign: "center",
        verticalAlign: "middle",
        labelPosition,
      },
    ]
    const theirs = await exportScene({
      type: "svg",
      data: { elements: elements as never, files: null },
      config: { skipInliningFonts: true, canvasBackgroundColor: false },
    })
    const mine = await renderPreview(JSON.stringify({ elements }))
    // The label's own group: the one right around its <text>.
    const labelAt = (svg: string) =>
      /<g[^>]*transform="translate\(([-\d.]+) ([-\d.]+)\)[^>]*><text/
        .exec(svg)
        ?.slice(1)
        .map(Number) ?? []
    const [x, y] = labelAt(theirs.outerHTML)
    const [myX, myY] = labelAt(mine ?? "")
    expect(myX, JSON.stringify(arrow)).toBeCloseTo(x, 0)
    expect(myY, JSON.stringify(arrow)).toBeCloseTo(y, 0)
  }
}, 30_000)

test("a frame's name, or its default one, is cut to its frame", () => {
  const nameAt = (width: number, name?: string) =>
    previewScene([{ ...base, type: "frame", width, name }])[0].name
  expect(nameAt(400, "Quarterly planning")).toBe("Quarterly planning")
  expect(nameAt(80, "Quarterly planning")).toBe("Quarterly ...")
  expect(nameAt(5, "Quarterly planning")).toBe(" ")
  expect(nameAt(400)).toBe("Frame")
  expect(nameAt(18)).toBe("...")
})
