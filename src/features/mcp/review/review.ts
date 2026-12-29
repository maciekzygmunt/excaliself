// What an agent sees of a drawing before handing it over: a PNG through the
// same exporter as export_drawing, sized to stay readable, plus the layout
// issues in it with element references to fix them by. HTML screens are
// drawn as wireframes of the sanitized content instead of
// export's placeholder, and anything the preview can't show is named.

import { randomBytes } from "node:crypto"
import { allowedTags, embedTitle } from "@/features/embeds/html"
import { readEmbed } from "@/features/embeds/model"
import { readElement } from "../export/elements"
import { withGlyphsOnly } from "../export/fonts"
import { exportImage } from "../export/image"
import { elementBounds, generateShape, LINEAR_TYPES } from "../export/shape"
import type { ExportFile } from "../export/svg"
import { diagnose, type Issue } from "./diagnose"
import { type Paint, wireframe } from "./wireframe"

/** Longest side of a preview, in pixels: what vision models take whole. */
const MAX_SIDE = 1568
/** Scene pixels drawn per preview pixel stays at most this. */
const MAX_SCALE = 2
/** Below this scale text gets hard to read, so an edit shows its area. */
const READABLE_SCALE = 0.6
/** Room around an edit's area. */
const MARGIN = 120
const MAX_ISSUES = 20
// Content this far past a screen's edge is a scrollbar, not a rounding error.
const OVERFLOW = 8

export type View = "auto" | "changes" | "all"

type Box = { x: number; y: number; width: number; height: number }
type Raw = Record<string, unknown>

export type ReviewInput = {
  /** The whole scene as it would be. */
  elements: readonly Raw[]
  /** Only the images in the preview crop, including its rendering margin. */
  loadFiles?: (images: readonly Raw[]) => Promise<Map<string, ExportFile>>
  backgroundColor: string
  /** An edit's new and changed element ids: issues and "changes" view. */
  focus?: ReadonlySet<string>
  /** The scene before an edit, to spot arrows it leaves unattached. */
  before?: ReadonlyMap<string, Raw>
  view?: View
  /** How the agent refers to an element: its input slot or its id. */
  refOf: (id: string) => string
}

export type ScreenReport = {
  element: string
  title: string | null
  render: "wireframe"
  buttonsWithoutDestination?: string[]
  removed?: string[]
}

export type Review = {
  png: Buffer | null
  image: { width: number; height: number; scale: number; area: Box } | null
  issues: {
    kind:
      | Issue["kind"]
      | "screen-overflow"
      | "detached-arrow"
      | "style-mismatch"
    message: string
    elements: string[]
    at: [number, number]
  }[]
  /** Issues past the first MAX_ISSUES. */
  moreIssues: number
  screens: ScreenReport[]
  /** What the image can't show faithfully. */
  notes: string[]
}

const num = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0
const str = (value: unknown) => (typeof value === "string" ? value : "")

const union = (boxes: Box[]): Box | null => {
  if (!boxes.length) return null
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const box of boxes) {
    x1 = Math.min(x1, box.x)
    y1 = Math.min(y1, box.y)
    x2 = Math.max(x2, box.x + box.width)
    y2 = Math.max(y2, box.y + box.height)
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
}

const grow = (box: Box, by: number): Box => ({
  x: box.x - by,
  y: box.y - by,
  width: box.width + by * 2,
  height: box.height + by * 2,
})

const meets = (a: Box, b: Box) =>
  a.x <= b.x + b.width &&
  b.x <= a.x + a.width &&
  a.y <= b.y + b.height &&
  b.y <= a.y + a.height

const scaleFor = (area: Box) =>
  Math.min(
    MAX_SCALE,
    MAX_SIDE / Math.max(area.width, 1),
    MAX_SIDE / Math.max(area.height, 1),
  )

const quote = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim()
  return JSON.stringify(flat.length > 40 ? `${flat.slice(0, 40)}…` : flat)
}

/** What an HTML source loses to the sanitizer, in a few words each. */
function removedContent(html: string): string[] {
  const removed = new Set<string>()
  for (const [, tag] of html.matchAll(/<([a-z][a-z0-9-]*)/gi)) {
    const name = tag.toLowerCase()
    if (
      !allowedTags.has(name) &&
      !["html", "head", "body", "style", "meta", "title"].includes(name)
    )
      removed.add(`<${name}>`)
  }
  for (const [image] of html.matchAll(/<img\b[^>]*>/gi))
    if (
      !/\bsrc\s*=\s*["']?data:image\/(png|jpeg|webp|gif);base64,/i.test(image)
    )
      removed.add("images without a data: URL")
  if (/url\(\s*["']?(?!data:)|@import/i.test(html))
    removed.add("CSS url() and @import (blocked)")
  if (/@font-face/i.test(html)) removed.add("web fonts (blocked)")
  if (/\son[a-z]+\s*=/i.test(html)) removed.add("event handler attributes")
  return [...removed]
}

const FONTS: Record<number, string> = {
  5: "hand-drawn",
  6: "normal",
  3: "code",
}
const DRAWN = new Set(["rectangle", "ellipse", "diamond", "arrow", "line"])

/** The value most elements share, when a clear majority does. */
function majority(values: number[]): number | null {
  if (values.length < 3) return null
  const counts = new Map<number, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  const [value, n] = [...counts].sort((a, b) => b[1] - a[1])[0]
  return n / values.length >= 0.6 ? value : null
}

/** New elements drawn unlike the rest: an edit's adds don't take its style. */
function styleMismatches(
  live: readonly Raw[],
  before: ReadonlyMap<string, Raw>,
  focus: ReadonlySet<string>,
  refOf: (id: string) => string,
): Review["issues"] {
  const existing = [...before.values()].filter(
    (element) => !element.isDeleted && !focus.has(str(element.id)),
  )
  // Library copies keep their own look on purpose, and come grouped.
  const added = live.filter(
    (element) =>
      focus.has(str(element.id)) &&
      !before.has(str(element.id)) &&
      !(Array.isArray(element.groupIds) && element.groupIds.length),
  )
  const issues: Review["issues"] = []
  const check = (
    of: (element: Raw) => boolean,
    read: (element: Raw) => number,
    say: (theirs: number, ours: number) => string | null,
  ) => {
    const usual = majority(existing.filter(of).map(read))
    if (usual === null) return
    const odd = added.filter(
      (element) => of(element) && read(element) !== usual,
    )
    const message = odd.length && say(read(odd[0]), usual)
    if (!message) return
    const owners = [
      ...new Set(
        odd.map((element) => str(element.containerId) || str(element.id)),
      ),
    ]
    issues.push({
      kind: "style-mismatch",
      message,
      elements: owners.slice(0, 8).map(refOf),
      at: [Math.round(num(odd[0].x)), Math.round(num(odd[0].y))],
    })
  }
  check(
    (element) => DRAWN.has(str(element.type)),
    (element) => num(element.roughness),
    (theirs, ours) =>
      `New shapes or arrows have roughness ${theirs}, but the drawing uses ${ours}. Give "roughness": ${ours} to what you add.`,
  )
  check(
    (element) => element.type === "text",
    (element) => num(element.fontFamily),
    (theirs, ours) =>
      FONTS[ours]
        ? `New text uses the ${FONTS[theirs] ?? "another"} font, but the drawing uses "${FONTS[ours]}". Give "fontFamily": "${FONTS[ours]}" to what you add.`
        : null,
  )
  return issues
}

let nextFile = 0
const fileId = () => `preview-${randomBytes(6).toString("hex")}-${nextFile++}`

/** Stand-in elements for a wireframe's paints, inside the screen's box. */
function paintElements(
  paints: Paint[],
  frameId: string,
  box: Box,
  files: Map<string, ExportFile>,
): Raw[] {
  const bottom = box.height
  const common = {
    frameId,
    angle: 0,
    roughness: 0,
    opacity: 100,
    strokeWidth: 1,
  }
  return paints.flatMap((paint, index): Raw[] => {
    const id = `${fileId()}-${index}`
    if (paint.y >= bottom || paint.x >= box.width) return []
    if (paint.kind === "text") {
      const lineHeight = paint.fontSize * 1.25
      return [
        {
          ...common,
          id,
          type: "text",
          x: box.x + paint.x,
          y: box.y + paint.y,
          width: 0,
          height: lineHeight,
          text: paint.text,
          originalText: paint.text,
          fontSize: paint.fontSize,
          fontFamily: paint.mono ? 3 : 6,
          lineHeight: 1.25,
          textAlign: "left",
          strokeColor: paint.color,
        },
      ]
    }
    if (paint.kind === "image") {
      const file = fileId()
      const mimeType = paint.dataUrl.slice(5, paint.dataUrl.indexOf(";"))
      files.set(file, { mimeType, dataURL: paint.dataUrl })
      return [
        {
          ...common,
          id,
          type: "image",
          fileId: file,
          x: box.x + paint.x,
          y: box.y + paint.y,
          width: paint.width,
          height: paint.height,
        },
      ]
    }
    return [
      {
        ...common,
        id,
        type: "rectangle",
        x: box.x + paint.x,
        y: box.y + paint.y,
        width: Math.min(paint.width, box.width - paint.x),
        height: Math.min(paint.height, bottom - paint.y),
        strokeColor: paint.stroke,
        backgroundColor: paint.fill,
        fillStyle: "solid",
        roundness: paint.round ? { type: 3 } : null,
        seed: 1,
      },
    ]
  })
}

function drawScreen(html: string, box: Box, files: Map<string, ExportFile>) {
  const frame = wireframe(html, box.width)
  const id = fileId()
  return {
    id,
    ...frame,
    elements: [
      {
        id,
        type: "rectangle",
        ...box,
        angle: 0,
        roughness: 0,
        opacity: 100,
        strokeWidth: 1,
        strokeColor: "#ced4da",
        backgroundColor: frame.background,
        fillStyle: "solid",
        roundness: null,
        seed: 1,
      },
      ...paintElements(frame.paints, id, box, files),
    ],
  }
}

/** Reviews a scene. Writes nothing. */
export async function reviewScene(input: ReviewInput): Promise<Review> {
  const { focus, refOf } = input
  // An imported stroke without points has no bounds, even when removed.
  const visible = (element: Raw) =>
    !element.isDeleted &&
    (element.type !== "freedraw" || readElement(element).points.length > 0)
  const live = input.elements.filter(visible)
  const byId = new Map(live.map((element) => [str(element.id), element]))

  // Use the exporter's rotated bounds for framing and crop filtering.
  // Only lines and arrows need their generated paths to measure the curves.
  const boxes = new Map<Raw, Box>()
  const boxOf = (raw: Raw): Box => {
    const known = boxes.get(raw)
    if (known) return known
    const element = readElement(raw)
    const shape = LINEAR_TYPES.has(element.type)
      ? generateShape(element, input.backgroundColor)
      : []
    const [x, y, right, bottom] = elementBounds(element, shape)
    const box = { x, y, width: right - x, height: bottom - y }
    boxes.set(raw, box)
    return box
  }

  const boundTexts = new Map<unknown, Raw>()
  for (const element of live) {
    const container = str(element.containerId)
    if (element.type === "text" && !boundTexts.has(container))
      boundTexts.set(container, element)
  }
  const labelOf = (element: Raw) => {
    const text = boundTexts.get(element.id)
    return (
      embedTitle(element) ??
      (str(element.originalText) || str(element.text) || null) ??
      (text ? str(text.originalText) || str(text.text) : null)
    )
  }
  // Bound text is reported as its container.
  const ownerOf = (id: string) => {
    const container = str(byId.get(id)?.containerId)
    return container && byId.has(container) ? container : id
  }
  const name = (element: Raw) => {
    const type = readEmbed(element) ? "HTML screen" : str(element.type)
    const label = labelOf(element)
    return label ? `${type} ${quote(label)}` : type
  }
  const endOf = (binding: unknown) => {
    const id =
      binding && typeof binding === "object" && "elementId" in binding
        ? str(binding.elementId)
        : ""
    const element = byId.get(id)
    const label = element && labelOf(element)
    return label ? quote(label) : "?"
  }
  const describe = (id: string) => {
    const element = byId.get(ownerOf(id))
    if (!element) return id
    // Another arrow's label is in the way, not the arrow itself.
    if (ownerOf(id) !== id && element.type === "arrow")
      return `the label of ${name(element)}`
    if (element.type === "arrow" && !labelOf(element))
      return `arrow ${endOf(element.startBinding)} → ${endOf(element.endBinding)}`
    return name(element)
  }

  // The area to draw: everything, or an edit's surroundings when the whole
  // drawing would be too small to read.
  const all = union(live.map(boxOf))
  // Removed elements count where they were.
  const focusBoxes = focus
    ? [
        ...live.filter((element) => focus.has(ownerOf(str(element.id)))),
        ...[...focus].flatMap((id) => {
          const gone = byId.has(id) ? undefined : input.before?.get(id)
          return gone && visible(gone) ? [gone] : []
        }),
      ].map(boxOf)
    : []
  const changes = union(focusBoxes)
  const view = input.view ?? "auto"
  let area = all ? grow(all, 20) : changes && grow(changes, MARGIN)
  if (changes && view !== "all") {
    const around = grow(changes, MARGIN)
    if (view === "changes" || (area && scaleFor(area) < READABLE_SCALE))
      area = around
  }

  const notes: string[] = []
  const changed = (id: string) => Number(!!focus?.has(ownerOf(id)))
  const findings = diagnose(live, focus)
  const issues: Review["issues"] = findings
    .slice(0, MAX_ISSUES)
    .map((found) => {
      // An overlap reads either way: name what the edit changed first.
      const issue =
        found.kind === "overlap"
          ? {
              ...found,
              ids: [...found.ids].sort((x, y) => changed(y) - changed(x)),
            }
          : found
      const [a, b] = issue.ids.map(describe)
      const message = {
        overlap: `${a} overlaps ${b}. Move one, or make room.`,
        "text-overflow":
          issue.ids.length === 1
            ? `The label of ${a} doesn't fit inside it. Make the shape bigger or the label shorter.`
            : `${a} runs past the edge of ${b}. Shorten it, wrap it, or enlarge ${b}.`,
        "arrow-crosses-shape": `${a} passes through ${b}, which it doesn't connect. Move shapes so its path is clear.`,
        "hidden-under-screen": `${a} is under ${b}, and screens draw on top, so it's hidden. Move one.`,
      }[issue.kind]
      return {
        kind: issue.kind,
        message,
        elements: issue.ids.map((id) => refOf(ownerOf(id))),
        at: issue.at,
      }
    })

  for (const element of live) {
    const id = str(element.id)
    const old = input.before?.get(id)
    if (element.type !== "arrow" || !old || !focus?.has(id)) continue
    for (const end of ["start", "end"] as const) {
      const binding = `${end}Binding`
      if (!old[binding] || element[binding]) continue
      const point = Array.isArray(element.points)
        ? (element.points.at(end === "start" ? 0 : -1) as number[])
        : [0, 0]
      issues.push({
        kind: "detached-arrow",
        message: `${describe(id)} loses the shape at its ${end}, which this edit removes. Remove the arrow too, or point it at another shape.`,
        elements: [refOf(id)],
        at: [
          Math.round(num(element.x) + num(point?.[0])),
          Math.round(num(element.y) + num(point?.[1])),
        ],
      })
    }
  }

  if (input.before && focus)
    issues.push(...styleMismatches(live, input.before, focus, refOf))

  // HTML screens, drawn from their content.
  const shown = area
  const scale = shown ? scaleFor(shown) : 1
  const htmlScreens = live.flatMap((element) => {
    const embed = readEmbed(element)
    if (!embed) return []
    const box = boxOf(element)
    const relevant = !focus || focus.has(str(element.id))
    if (!relevant && !(shown && meets(box, shown))) return []
    return [{ element, html: embed.html, box, links: embed.links, relevant }]
  })
  // Keep the whole scene for diagnosis, but read image bytes only for the
  // elements the renderer will see. Stored images can total 20 MB.
  const near = shown && grow(shown, 50)
  const cropped = near
    ? live.filter((element) => meets(boxOf(element), near))
    : live
  const images = cropped.filter((element) => element.type === "image")
  const files =
    input.loadFiles && images.length
      ? await input.loadFiles(images)
      : new Map<string, ExportFile>()
  const wireframes = new Map<Raw, Raw[]>()
  const wireframeIds = new Set<string>()
  const screens: ScreenReport[] = []
  for (const screen of htmlScreens) {
    const result = drawScreen(screen.html, screen.box, files)
    wireframeIds.add(result.id)
    wireframes.set(screen.element, result.elements)
    if (!screen.relevant) continue
    const id = str(screen.element.id)
    const overX = result.contentWidth - screen.box.width
    const overY = result.contentHeight - screen.box.height
    if (overX > OVERFLOW || overY > OVERFLOW) {
      const parts = [
        overY > OVERFLOW ? `about ${Math.round(overY)} px taller` : "",
        overX > OVERFLOW ? `about ${Math.round(overX)} px wider` : "",
      ].filter(Boolean)
      issues.push({
        kind: "screen-overflow",
        message: `The content of ${describe(id)} is ${parts.join(" and ")} than the screen in the wireframe. Check whether scrolling is intended. Enlarge the screen (width/height) or shorten the content.`,
        elements: [refOf(id)],
        at: [
          Math.round(screen.box.x + screen.box.width / 2),
          Math.round(screen.box.y + screen.box.height),
        ],
      })
    }
    const linked = new Set(screen.links.map((link) => link.button))
    const dead = result.buttons
      .map((button) => button.key)
      .filter((key) => !linked.has(key))
    const removed = removedContent(screen.html)
    screens.push({
      element: refOf(id),
      title: embedTitle(screen.element),
      render: "wireframe",
      ...(dead.length ? { buttonsWithoutDestination: dead } : {}),
      ...(removed.length ? { removed } : {}),
    })
  }
  if (htmlScreens.length)
    notes.push(
      "HTML screens are wireframes: text, controls and rough layout, with most CSS (fonts, shadows, grid, positioning) ignored. Sizes and overflow are estimates.",
    )

  // What the exporter can't draw as the canvas does.
  const drawnArea = (element: Raw) => !shown || meets(boxOf(element), shown)
  for (const element of live) {
    if (!drawnArea(element)) continue
    const id = str(element.id)
    if (element.type === "image") {
      const file = str(element.fileId)
      if (!file || !files.has(file))
        notes.push(
          `${refOf(id)} (image) has no stored file yet, so it's blank here.`,
        )
    } else if (
      (element.type === "embeddable" || element.type === "iframe") &&
      !readEmbed(element)
    ) {
      notes.push(
        `${refOf(id)} (${str(element.link) || "web embed"}) is a website embed; the preview shows a placeholder, not the page.`,
      )
    } else if (element.type === "text" && (!focus || focus.has(ownerOf(id)))) {
      const text = str(element.text)
      if (withGlyphsOnly(text) !== text)
        notes.push(
          `${describe(id)} has characters (e.g. emoji) that the preview can't draw; the canvas shows them.`,
        )
    }
  }

  if (!live.length) notes.push("The result is an empty drawing.")
  if (scale < READABLE_SCALE)
    notes.push(
      `The area is large, so the image is at ${Math.round(scale * 100)}% and small text may be unreadable. Issues are still checked at full size.${focus && view !== "changes" ? ' view "changes" shows only the edit\'s area.' : ""}`,
    )

  // Replace HTML in place to keep its stacking order among website embeds.
  const scene = cropped.flatMap(
    (element) => wireframes.get(element) ?? [element],
  )
  const image =
    shown &&
    (await exportImage(scene, files, {
      format: "png",
      wireframeIds,
      darkMode: false,
      background: true,
      backgroundColor: input.backgroundColor,
      padding: 0,
      scale,
      bounds: [shown.x, shown.y, shown.x + shown.width, shown.y + shown.height],
    }))

  const round = (box: Box): Box => ({
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.round(box.width),
    height: Math.round(box.height),
  })
  return {
    png: image ? image.data : null,
    image:
      image && shown
        ? {
            width: image.width,
            height: image.height,
            scale: Math.round(scale * 100) / 100,
            area: round(shown),
          }
        : null,
    issues: issues.slice(0, MAX_ISSUES),
    moreIssues:
      Math.max(0, findings.length - MAX_ISSUES) +
      Math.max(0, issues.length - MAX_ISSUES),
    screens,
    notes: [...new Set(notes)].slice(0, 10),
  }
}
