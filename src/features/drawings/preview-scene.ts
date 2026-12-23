// Gets a stored scene ready for its Gallery preview: bounds the work, and
// fixes up what the server's SVG renderer takes as stored but Excalidraw
// works out on export.

import {
  type Element,
  type Point,
  readElement,
} from "@/features/mcp/export/elements"
import {
  absoluteCoords,
  curvePathOps,
  generateShape,
  generator,
} from "@/features/mcp/export/shape"

type RawElement = Record<string, unknown>

// Work is counted in steps of about 10 µs. Rendering blocks the server, so a
// scene past the first limit gets no preview, and one past the second gets
// plain fills, which look the same as dense hatching at a card's size.
const MAX_WORK = 50_000
const MAX_HATCH_LINES = 20_000

const HATCH_PASSES: Record<string, number> = {
  hachure: 1,
  zigzag: 2,
  "cross-hatch": 2,
}

function size({ points, width, height }: Element) {
  if (!points.length) return Math.abs(width) + Math.abs(height)
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of points) {
    x1 = Math.min(x1, x)
    y1 = Math.min(y1, y)
    x2 = Math.max(x2, x)
    y2 = Math.max(y2, y)
  }
  return x2 - x1 + (y2 - y1)
}

/** The steps to draw an element, besides its hatching. */
const workOf = (element: Element) =>
  2 +
  element.points.length / 10 +
  element.text.split("\n").length +
  element.text.length / 100 +
  // rough.js draws a bigger ellipse with more segments.
  (element.type === "ellipse" ? Math.sqrt(size(element)) : 0)

/** The lines rough.js hatches an element with, at most. */
function hatchLines(element: Element) {
  if (element.fillStyle === "solid") return 0
  if (element.backgroundColor === "transparent") return 0
  const gap = Math.max(Math.round(element.strokeWidth * 4), 0.1)
  return (size(element) / gap) * (HATCH_PASSES[element.fillStyle] ?? 1e9)
}

/** The scene to render, or null when that would take too long. */
export function previewScene(raw: RawElement[]): RawElement[] | null {
  const scene = raw
    .filter((element) => !element.isDeleted)
    .map((source) => ({ source, element: readElement(source) }))
  let work = 0
  let hatching = 0
  for (const { element } of scene) {
    work += workOf(element)
    hatching += hatchLines(element)
  }
  if (work > MAX_WORK) return null

  const arrows = new Map(
    scene.flatMap(({ element }) =>
      element.type === "arrow" ? [[element.id, element] as const] : [],
    ),
  )
  return scene.map(({ source, element }) => {
    if (hatching > MAX_HATCH_LINES && element.fillStyle !== "solid")
      return { ...source, fillStyle: "solid" }
    if (element.type === "frame" || element.type === "magicframe")
      return element.name
        ? { ...source, name: fitFrameName(element.name, element.width) }
        : source
    const arrow = element.containerId && arrows.get(element.containerId)
    if (element.type !== "text" || !arrow || arrow.points.length < 2)
      return source
    const [x, y] = labelCenter(arrow, source.labelPosition)
    return { ...source, x: x - element.width / 2, y: y - element.height / 2 }
  })
}

const CURVE_STEPS = 32

/** An arrow's segments in scene coordinates, each as points along it. */
function pathSegments(arrow: Element): Point[][] {
  const { points } = arrow
  let segments: Point[][] = points
    .slice(1)
    .map((point, i) => [points[i], point])
  if (arrow.roundness && !arrow.elbowed) {
    const curve = generator.curve(points as [number, number][], {
      roughness: 0,
      disableMultiStroke: true,
      preserveVertices: true,
    })
    segments = curvePathOps(curve)
      .filter(({ op }) => op === "bcurveTo")
      .map(({ data: [ax, ay, bx, by, x, y] }, i) => {
        const [x0, y0] = points[i]
        return Array.from({ length: CURVE_STEPS + 1 }, (_, step): Point => {
          const t = step / CURVE_STEPS
          const s = 1 - t
          const at = (p0: number, p1: number, p2: number, p3: number) =>
            s ** 3 * p0 +
            3 * s ** 2 * t * p1 +
            3 * s * t ** 2 * p2 +
            t ** 3 * p3
          return [at(x0, ax, bx, x), at(y0, ay, by, y)]
        })
      })
  }
  // Elbow arrows don't rotate.
  const angle = arrow.elbowed ? 0 : arrow.angle
  const { cx, cy } = absoluteCoords(arrow, generateShape(arrow, "#ffffff"))
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return segments.map((segment) =>
    segment.map(([px, py]): Point => {
      const x = arrow.x + px - cx
      const y = arrow.y + py - cy
      return [cx + x * cos - y * sin, cy + x * sin + y * cos]
    }),
  )
}

/** The point `fraction` of the way along `path`, by length. */
function pointAlong(path: Point[], fraction: number): Point {
  const lengths = path
    .slice(1)
    .map(([x, y], i) => Math.hypot(x - path[i][0], y - path[i][1]))
  let left = fraction * lengths.reduce((sum, length) => sum + length, 0)
  for (const [i, length] of lengths.entries()) {
    if (left <= length && length > 0) {
      const [x, y] = path[i]
      const [toX, toY] = path[i + 1]
      return [x + ((toX - x) * left) / length, y + ((toY - y) * left) / length]
    }
    left -= length
  }
  return path[path.length - 1]
}

/**
 * Where Excalidraw centers an arrow's label, which it works out on every draw:
 * at `labelPosition` along the arrow, else on its middle point or segment.
 */
function labelCenter(arrow: Element, labelPosition: unknown): Point {
  const segments = pathSegments(arrow)
  if (typeof labelPosition === "number")
    return pointAlong(segments.flat(), Math.min(Math.max(labelPosition, 0), 1))
  const middle = segments[Math.floor((arrow.points.length - 1) / 2)]
  return arrow.points.length % 2 === 1 ? middle[0] : pointAlong(middle, 0.5)
}

// Helvetica's advance widths for U+20 to U+7E, in thousandths of an em.
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278,
  278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584,
  584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222,
  500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500,
  500, 334, 260, 334, 584,
]
const FRAME_NAME_SIZE = 14

/** A frame's name, cut to the frame's width as Excalidraw does. */
function fitFrameName(name: string, width: number) {
  const charWidth = (char: string) => {
    // An accented letter is as wide as its base.
    const code = char.normalize("NFD").codePointAt(0) ?? 0
    const units = HELVETICA_WIDTHS[code - 0x20] ?? (code < 0x2e80 ? 600 : 1000)
    return (units * FRAME_NAME_SIZE) / 1000
  }
  const dots = 3 * charWidth(".")
  let used = 0
  let end = 0
  for (const char of name) {
    used += charWidth(char)
    if (used > width) break
    if (used + dots <= width) end += char.length
  }
  if (used <= width) return name
  // Excalidraw leaves the name out; an empty one would read "Frame".
  return dots <= width ? `${name.slice(0, end)}...` : " "
}
