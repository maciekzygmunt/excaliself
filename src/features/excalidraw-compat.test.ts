// @vitest-environment jsdom
import { expect, test } from "vitest"
import type { SceneElement } from "./collab/protocol"
import { digestScene, withHeld, withoutHeld } from "./collab/scene-digest"
import { renderPreview } from "./drawings/preview"
import { toExcalidrawFile } from "./mcp/export/scene-file"
import { renderSvg } from "./mcp/export/svg"
import { options, PNG, scene as svgScene } from "./mcp/export/svg-fixture"
import { buildScene } from "./mcp/scene/build"

// Load the real editor once for all four compatibility checks. It reads a
// canvas context at import time, before any individual test runs.
HTMLCanvasElement.prototype.getContext = (() => ({
  measureText: () => ({ width: 0 }),
})) as never
Object.assign(globalThis, {
  Path2D: class {},
  FontFace: class {
    constructor(public family: string) {}
  },
})
const { exportScene, getNonDeletedElements, restoreElements, serializeAsJSON } =
  await import("@excalidraw/excalidraw")

test("draws a scene as Excalidraw's own SVG export does", async () => {
  const theirs = await exportScene({
    type: "svg",
    data: {
      elements: svgScene as never,
      appState: { viewBackgroundColor: "#ffffff" },
      files: {
        file1: { id: "file1", mimeType: "image/png", dataURL: PNG, created: 1 },
      } as never,
    },
    config: { skipInliningFonts: true },
  })
  const mine = await renderSvg(
    svgScene,
    new Map([["file1", { mimeType: "image/png", dataURL: PNG }]]),
    options,
  )

  // Same drawing, apart from deliberate differences: where <defs> and clip
  // paths go (and their ids), fonts, empty masks, and the pivot of unrotated
  // elements, which moves nothing.
  const normalize = (svg: string) =>
    svg
      .replace(
        /<metadata><\/metadata>|<mask><\/mask>|<defs>[\s\S]*?<\/defs>|<clipPath[\s\S]*?<\/clipPath>/g,
        "",
      )
      .replace(/clip-path="url\(#(clip-)?/g, 'clip-path="url(#')
      .replace(/rotate\(0 [^)]*\)/g, "rotate(0)")
      .replace(/\d+\.\d+/g, (n) => Number(n).toFixed(3))
      .split(/(?=<)/)
  expect(normalize(mine?.svg ?? "")).toEqual(normalize(theirs.outerHTML))
})

test("writes what Excalidraw's Save to file writes", () => {
  const box = {
    id: "box",
    type: "rectangle",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
  }
  const elements = [
    box,
    { ...box, id: "gone", isDeleted: true, type: "image", fileId: "old" },
    {
      id: "arrow",
      type: "arrow",
      x: 0,
      y: 0,
      points: [
        [0, 0],
        [10, 0],
      ],
      lastCommittedPoint: [10, 0],
    },
    { ...box, id: "photo", type: "image", fileId: "f1" },
  ]
  const file = (id: string) => ({
    id,
    mimeType: "image/png",
    dataURL: "data:image/png;base64,AA==",
    created: 1,
  })
  const scene = {
    elements,
    appState: { viewBackgroundColor: "#fff", gridSize: 20, zoom: { value: 2 } },
    files: new Map([
      ["f1", file("f1")],
      ["old", file("old")],
    ]),
  }

  const theirs = serializeAsJSON(
    getNonDeletedElements(elements as never),
    scene.appState as never,
    Object.fromEntries(scene.files) as never,
    "local",
  )
  // Theirs is indented; the keys and their order are the same.
  expect(toExcalidrawFile({ ...scene, source: window.location.origin })).toBe(
    JSON.stringify(JSON.parse(theirs)),
  )
})

test("Excalidraw restores a built scene without dropping or detaching anything", () => {
  const elements = buildScene({
    direction: "TB",
    elements: [
      { type: "rectangle", id: "web", label: "Web" },
      {
        type: "diamond",
        id: "cache",
        label: "Cached?",
        fontFamily: "code",
        textAlign: "right",
        roundness: "round",
      },
      { type: "ellipse", id: "db", label: "Postgres" },
      { type: "arrow", from: "web", to: "cache" },
      { type: "arrow", from: "cache", to: "db", label: "miss" },
      { type: "arrow", from: "cache", to: "web", strokeStyle: "dashed" },
      { type: "text", text: "Read path" },
      { type: "line", start: [0, 0], end: [100, 50] },
    ],
    style: {
      fontFamily: "normal",
      roughness: 0,
      roundness: "sharp",
      opacity: 80,
      fillStyle: "cross-hatch",
    },
    clusters: [
      { id: "backend", label: "Backend", parent: null, members: ["db"] },
    ],
  })

  const restored = restoreElements(elements as never, null, {
    repairBindings: true,
  })

  expect(restored).toEqual(elements)
})

test("arrow labels go where Excalidraw's export puts them, not where they were stored", async () => {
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
})

test("a scene put back together from the opened one restores as the Room's own", () => {
  const elements: SceneElement[] = svgScene as never
  const room = elements.map((element, i) => ({
    ...element,
    index: `a${String(i).padStart(3, "0")}V`,
    updated: 1,
  }))
  const opened = restoreElements(room as never, null)
  const partial = withoutHeld(room, digestScene(opened).buckets)
  expect(partial?.elements).toEqual([])

  const scene = partial && withHeld(partial, opened)
  expect(restoreElements(scene as never, null)).toEqual(
    restoreElements(room as never, null),
  )
})
