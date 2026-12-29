// Layout problems an agent should fix before handing a drawing over: shapes
// and text that overlap by accident, labels that spill out of their shape,
// and arrows that cut through shapes they don't connect. Pure geometry on the
// stored elements, so a preview and the saved drawing get the same answer.
// Intended layouts stay quiet: a shape inside another, a label in its shape,
// an arrow touching its own ends, and parts of one group.

import { type Element, readElement } from "../export/elements"
import { absoluteCoords, generateShape, rotate } from "../export/shape"
import { type ShapeType, textSpace } from "../scene/elements"

export type IssueKind =
  | "overlap"
  | "text-overflow"
  | "arrow-crosses-shape"
  | "hidden-under-screen"

export type Issue = {
  kind: IssueKind
  /** Element ids, most relevant first. */
  ids: string[]
  /** Scene point at the problem, for finding it in the image. */
  at: [number, number]
}

type Point = readonly [number, number]
type Rect = { x1: number; y1: number; x2: number; y2: number }

// Overlaps thinner than this read as touching, not overlapping.
const TOUCH = 4
// An arrow may graze a shape's outline by this much.
const GRAZE = 4
// How far from a shape an unattached arrow end still counts as "at" it.
const NEAR = 10

const SHAPES = new Set(["rectangle", "ellipse", "diamond", "stickynote"])
const SCREENS = new Set(["embeddable", "iframe"])
/** What can contain other elements on purpose. */
const CONTAINERS = new Set([...SHAPES, "image", "frame", "magicframe"])
/** Boxes that take part in overlap checks. */
const SOLIDS = new Set([...SHAPES, ...SCREENS, "image", "text"])

const polygonOf = (element: Element, inset = 0): Point[] => {
  const cx = element.x + element.width / 2
  const cy = element.y + element.height / 2
  const hw = Math.max(Math.abs(element.width) / 2 - inset, 0.5)
  const hh = Math.max(Math.abs(element.height) / 2 - inset, 0.5)
  let local: Point[]
  if (element.type === "ellipse") {
    local = Array.from({ length: 24 }, (_, i) => {
      const t = (i / 24) * Math.PI * 2
      return [Math.cos(t) * hw, Math.sin(t) * hh] as const
    })
  } else if (element.type === "diamond") {
    local = [
      [0, -hh],
      [hw, 0],
      [0, hh],
      [-hw, 0],
    ]
  } else {
    local = [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ]
  }
  const cos = Math.cos(element.angle)
  const sin = Math.sin(element.angle)
  return local.map(([x, y]) => [cx + x * cos - y * sin, cy + x * sin + y * cos])
}

const rectOf = (points: readonly Point[]): Rect => ({
  x1: Math.min(...points.map(([x]) => x)),
  y1: Math.min(...points.map(([, y]) => y)),
  x2: Math.max(...points.map(([x]) => x)),
  y2: Math.max(...points.map(([, y]) => y)),
})

const area = (r: Rect) => Math.max(0, r.x2 - r.x1) * Math.max(0, r.y2 - r.y1)

const intersection = (a: Rect, b: Rect): Rect => ({
  x1: Math.max(a.x1, b.x1),
  y1: Math.max(a.y1, b.y1),
  x2: Math.min(a.x2, b.x2),
  y2: Math.min(a.y2, b.y2),
})

function inside(point: Point, polygon: readonly Point[]): boolean {
  let hit = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]
    const [xj, yj] = polygon[j]
    if (
      yi > point[1] !== yj > point[1] &&
      point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi
    )
      hit = !hit
  }
  return hit
}

const cross = (o: Point, a: Point, b: Point) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

/** First crossing along the segment, in scene coordinates. */
function segmentHits(
  a: Point,
  b: Point,
  polygon: readonly Point[],
): Point | null {
  if (inside(a, polygon)) return a
  let first = Infinity
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const c = polygon[j]
    const d = polygon[i]
    const start = cross(c, d, a)
    const end = cross(c, d, b)
    if (start * end < 0 && cross(a, b, c) * cross(a, b, d) < 0)
      first = Math.min(first, start / (start - end))
  }
  if (!Number.isFinite(first)) return inside(b, polygon) ? b : null
  return [a[0] + first * (b[0] - a[0]), a[1] + first * (b[1] - a[1])]
}

/** Separating axis test; every polygon here is convex. */
function polygonsOverlap(a: readonly Point[], b: readonly Point[]) {
  for (const polygon of [a, b]) {
    for (let i = 0; i < polygon.length; i++) {
      const [x1, y1] = polygon[i]
      const [x2, y2] = polygon[(i + 1) % polygon.length]
      const axis = [y1 - y2, x2 - x1]
      const project = (points: readonly Point[]) =>
        points.map(([x, y]) => x * axis[0] + y * axis[1])
      const pa = project(a)
      const pb = project(b)
      if (
        Math.max(...pa) <= Math.min(...pb) ||
        Math.max(...pb) <= Math.min(...pa)
      )
        return false
    }
  }
  return true
}

type Item = {
  element: Element
  rect: Rect
  groups: Set<string>
  arrowLabel: boolean
  // Build once, only for boxes whose bounds intersect another box.
  inset?: Point[]
  grown?: Point[]
}

const center = (r: Rect): [number, number] => [
  Math.round((r.x1 + r.x2) / 2),
  Math.round((r.y1 + r.y2) / 2),
]

const sharesGroup = (a: Item, b: Item) =>
  [...a.groups].some((group) => b.groups.has(group))

/** Every corner of `inner`'s box sits inside `outer`, give or take a touch. */
function contains(outer: Item, inner: Item) {
  outer.grown ??= polygonOf(outer.element, -TOUCH)
  const grown = outer.grown
  const { x1, y1, x2, y2 } = inner.rect
  return (
    [
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2],
    ] as Point[]
  ).every((corner) => inside(corner, grown))
}

/** What an overlap of two boxes means, or null when it is intended. */
function overlapKind(a: Item, b: Item): Pick<Issue, "kind" | "ids"> | null {
  if (a.element.containerId === b.element.id) return null
  if (b.element.containerId === a.element.id) return null
  const screen = SCREENS.has(b.element.type)
    ? b
    : SCREENS.has(a.element.type)
      ? a
      : null
  if (screen) {
    const other = screen === a ? b : a
    // A shape around a screen frames it. Anything else under a screen is
    // hidden: screens draw on top.
    if (CONTAINERS.has(other.element.type) && contains(other, screen))
      return null
    return {
      kind: "hidden-under-screen",
      ids: [other.element.id, screen.element.id],
    }
  }
  const [outer, inner] = area(a.rect) >= area(b.rect) ? [a, b] : [b, a]
  const ids = [inner.element.id, outer.element.id]
  // An arrow's label belongs on its arrow, never on a shape.
  if (inner.arrowLabel || outer.arrowLabel) return { kind: "overlap", ids }
  if (!CONTAINERS.has(outer.element.type)) return { kind: "overlap", ids }
  // Coincident shapes hide one another, even though each fits in the other.
  if (contains(outer, inner)) {
    if (!SHAPES.has(inner.element.type) || !contains(inner, outer)) return null
    return { kind: "overlap", ids }
  }
  // Text that starts inside a shape is that shape's text, spilling out.
  const { x1, y1 } = inner.rect
  if (
    inner.element.type === "text" &&
    inside([x1 + TOUCH, y1 + TOUCH], polygonOf(outer.element))
  )
    return { kind: "text-overflow", ids }
  return { kind: "overlap", ids }
}

/**
 * The layout issues of a scene. With `focus`, only issues that involve one
 * of those element ids: an edit answers for what it touches. A dense scene
 * can have a finding per pair. Keep only the ones the caller will show.
 */
export function diagnose(
  rawElements: readonly Record<string, unknown>[],
  focus: ReadonlySet<string> | undefined,
  limit: number,
) {
  const elements = rawElements
    .filter((element) => !element.isDeleted)
    .map((raw) => ({ raw, element: readElement(raw) }))
  const byId = new Map(elements.map(({ element }) => [element.id, element]))
  const groupsOf = (raw: Record<string, unknown>) =>
    new Set(
      Array.isArray(raw.groupIds)
        ? raw.groupIds.filter((id) => typeof id === "string")
        : [],
    )
  const item = (raw: Record<string, unknown>, element: Element): Item => {
    return {
      element,
      rect: rectOf(polygonOf(element)),
      groups: groupsOf(raw),
      arrowLabel:
        !!element.containerId &&
        byId.get(element.containerId)?.type === "arrow",
    }
  }
  /** A shape's own label belongs to its shape, not to the overlap checks. */
  const isShapeLabel = (element: Element) => {
    const container = element.containerId && byId.get(element.containerId)
    return !!container && container.type !== "arrow"
  }
  const solids = elements
    .filter(
      ({ element }) =>
        SOLIDS.has(element.type) &&
        !isShapeLabel(element) &&
        element.width > 0 &&
        element.height > 0,
    )
    .map(({ raw, element }) => item(raw, element))
  // A label speaks for its shape in `focus`.
  const owner = (element: Element) =>
    (element.containerId && byId.get(element.containerId)?.id) || element.id
  const focused = (...items: Element[]) =>
    !focus || items.some((element) => focus.has(owner(element)))

  const issues: Issue[] = []
  let moreIssues = 0
  const keepIssue = () => {
    if (issues.length < limit) return true
    moreIssues++
    return false
  }

  // Labels larger than the room their shape leaves them.
  for (const { element } of elements) {
    if (element.type !== "text" || !isShapeLabel(element)) continue
    const container = byId.get(element.containerId as string) as Element
    if (!SHAPES.has(container.type) || !focused(container)) continue
    const type = (
      container.type === "stickynote" ? "rectangle" : container.type
    ) as ShapeType
    const overWidth = element.width - textSpace(type, Math.abs(container.width))
    const overHeight =
      element.height - textSpace(type, Math.abs(container.height))
    if ((overWidth > TOUCH || overHeight > TOUCH) && keepIssue()) {
      issues.push({
        kind: "text-overflow",
        ids: [container.id],
        at: center(rectOf(polygonOf(container))),
      })
    }
  }

  // Boxes that overlap without one holding the other. With a focus, only
  // pairs with a focused side, so a large drawing stays cheap.
  const order = new Map(solids.map((solid, index) => [solid, index]))
  const primary = focus ? solids.filter((s) => focused(s.element)) : solids
  const inset = (item: Item) => {
    item.inset ??= polygonOf(item.element, 1)
    return item.inset
  }
  for (const a of primary) {
    const ai = order.get(a) as number
    for (const b of solids) {
      const bi = order.get(b) as number
      if (bi <= ai && (!focus || focused(b.element))) continue
      const overlap = intersection(a.rect, b.rect)
      if (overlap.x2 - overlap.x1 <= TOUCH || overlap.y2 - overlap.y1 <= TOUCH)
        continue
      if (sharesGroup(a, b)) continue
      if (!polygonsOverlap(inset(a), inset(b))) continue
      // Keep paint order even when only the frontmost screen has focus.
      const kind = ai < bi ? overlapKind(a, b) : overlapKind(b, a)
      if (!kind || !keepIssue()) continue
      issues.push({
        ...kind,
        at: center(overlap),
      })
    }
  }

  // Arrows through shapes other than the ones they join.
  const holders = new Map<Item, boolean>()
  /** Group boxes are crossed on the way in or out; their members tell. */
  const isHolder = (outer: Item) => {
    let holds = holders.get(outer)
    if (holds === undefined) {
      holds =
        CONTAINERS.has(outer.element.type) &&
        solids.some(
          (inner) =>
            inner !== outer &&
            inner.element.type !== "text" &&
            area(intersection(outer.rect, inner.rect)) > 0 &&
            contains(outer, inner),
        )
      holders.set(outer, holds)
    }
    return holds
  }
  const focusedSolids = focus ? primary : solids
  for (const { raw, element: arrow } of elements) {
    if (arrow.type !== "arrow" || arrow.points.length < 2) continue
    // The exporter rotates around the drawn path's center, which can differ
    // from the center of the stored box. Only arrowhead fill uses the color.
    const pivot = arrow.angle
      ? absoluteCoords(arrow, generateShape(arrow, "transparent"))
      : null
    const points = arrow.points.map(([dx, dy]) => {
      const point: Point = [arrow.x + dx, arrow.y + dy]
      return pivot ? rotate(point, [pivot.cx, pivot.cy], arrow.angle) : point
    })
    const span = rectOf(points)
    const ends = new Set(
      [raw.startBinding, raw.endBinding].flatMap((binding) =>
        binding &&
        typeof binding === "object" &&
        "elementId" in binding &&
        typeof binding.elementId === "string"
          ? [binding.elementId]
          : [],
      ),
    )
    const groups = groupsOf(raw)
    const first = points[0]
    const last = points[points.length - 1]
    for (const target of focused(arrow) ? solids : focusedSolids) {
      const shape = target.element
      if (ends.has(shape.id) || shape.containerId === arrow.id) continue
      const { rect } = target
      if (
        span.x2 < rect.x1 ||
        span.x1 > rect.x2 ||
        span.y2 < rect.y1 ||
        span.y1 > rect.y2
      )
        continue
      if ([...target.groups].some((group) => groups.has(group))) continue
      const near = polygonOf(shape, -NEAR)
      if (inside(first, near) || inside(last, near)) continue
      const body = polygonOf(shape, shape.type === "text" ? 1 : GRAZE)
      let hit: Point | null = null
      for (let i = 1; i < points.length && !hit; i++)
        hit = segmentHits(points[i - 1], points[i], body)
      if (!hit || isHolder(target) || !keepIssue()) continue
      issues.push({
        kind: "arrow-crosses-shape",
        ids: [arrow.id, shape.id],
        at: [Math.round(hit[0]), Math.round(hit[1])],
      })
    }
  }
  return { issues, moreIssues }
}
