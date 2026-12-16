// A rough, browser-free picture of an HTML screen for previews: the
// sanitized markup laid out as blocks, lines of text and native controls,
// with a small CSS subset (display, flex rows, gap, padding, margin, font
// size, text alignment, colors, borders, widths and heights). Anything else
// in the CSS is ignored, so it shows what a screen says and roughly where,
// not exactly how it looks on the canvas.

import { parse, type DefaultTreeAdapterTypes as Tree } from "parse5"
import { dataUrlToBytes } from "@/features/drawings/file-bytes"
import { prepareHtml } from "@/features/embeds/html"
import { naturalSize } from "../scene/images"
import { measureText } from "../scene/text"

export type Paint =
  | {
      kind: "rect"
      x: number
      y: number
      width: number
      height: number
      fill: string
      stroke: string
      round: boolean
    }
  | {
      kind: "text"
      x: number
      y: number
      text: string
      fontSize: number
      color: string
      mono: boolean
    }
  | {
      kind: "image"
      x: number
      y: number
      width: number
      height: number
      dataUrl: string
    }

export type Wireframe = {
  buttons: ReturnType<typeof prepareHtml>["buttons"]
  paints: Paint[]
  /** The page's own background, which fills the whole screen. */
  background: string
  /** Size of the laid-out content, which may exceed the screen. */
  contentWidth: number
  contentHeight: number
}

type Display = "block" | "inline" | "inline-block" | "flex" | "none"
type Sides = [top: number, right: number, bottom: number, left: number]

type Style = {
  display: Display
  row: boolean
  gap: number
  padding: Sides
  margin: Sides
  fontSize: number
  textAlign: "left" | "center" | "right"
  color: string
  background: string | null
  border: string | null
  round: boolean
  width: string | null
  maxWidth: string | null
  height: string | null
  justify: "start" | "center" | "end" | "between"
  mono: boolean
}

const NUNITO = 6
const CASCADIA = 3
const LINE = 1.25
const TEXT_COLOR = "#1c1c24"

const BLOCKS = new Set(
  "address article aside blockquote body caption details dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr legend li main nav ol p pre section summary table tbody tfoot thead tr ul".split(
    " ",
  ),
)
const CONTROLS = new Set("button input select textarea progress img".split(" "))
// The UA's margins and font sizes, in em of the element's own font.
const HEADINGS: Record<string, [size: number, margin: number]> = {
  h1: [2, 0.67],
  h2: [1.5, 0.83],
  h3: [1.17, 1],
  h4: [1, 1.33],
  h5: [0.83, 1.67],
  h6: [0.67, 2.33],
}
const NAMED_COLORS: Record<string, string> = {
  white: "#ffffff",
  black: "#000000",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  gray: "#808080",
  grey: "#808080",
  orange: "#ffa500",
  yellow: "#ffff00",
  purple: "#800080",
  navy: "#000080",
  teal: "#008080",
  silver: "#c0c0c0",
  transparent: "transparent",
}

type Rule = {
  tag?: string
  classes: string[]
  id?: string
  declarations: [string, string][]
}

/** Simple selectors only, matched on their last compound part. */
function parseRules(css: string): Rule[] {
  // Drop comments and nested @-blocks such as @media.
  let flat = css.replace(/\/\*[\s\S]*?\*\//g, "")
  for (let guard = 0; /@[^{;]*\{[^{}]*\{/.test(flat) && guard < 20; guard++)
    flat = flat.replace(/@[^{;]*\{([^{}]*\{[^{}]*\})*[^{}]*\}/g, "")
  const rules: Rule[] = []
  for (const match of flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations = parseDeclarations(match[2])
    for (const selector of match[1].split(",")) {
      const last =
        selector
          .trim()
          .split(/[\s>+~]+/)
          .pop() ?? ""
      if (!last || /[:[*@]/.test(last)) continue
      const parts = last.match(/^([a-z][a-z0-9]*)?((?:[.#][\w-]+)*)$/i)
      if (!parts) continue
      rules.push({
        tag: parts[1]?.toLowerCase(),
        classes: [...parts[2].matchAll(/\.([\w-]+)/g)].map((m) => m[1]),
        id: parts[2].match(/#([\w-]+)/)?.[1],
        declarations,
      })
    }
  }
  return rules
}

const parseDeclarations = (text: string): [string, string][] =>
  text.split(";").flatMap((declaration) => {
    const at = declaration.indexOf(":")
    if (at < 0) return []
    const value = declaration
      .slice(at + 1)
      .replace(/!important/i, "")
      .trim()
    return [[declaration.slice(0, at).trim().toLowerCase(), value]]
  })

const attr = (el: Tree.Element, name: string) =>
  el.attrs.find((a) => a.name === name)?.value

function matches(rule: Rule, el: Tree.Element) {
  if (rule.tag && rule.tag !== el.tagName) return false
  if (rule.id && attr(el, "id") !== rule.id) return false
  const classes = (attr(el, "class") ?? "").split(/\s+/)
  return rule.classes.every((name) => classes.includes(name))
}

function color(value: string): string | null {
  const token = value.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|\b[a-z]+\b/i)?.[0]
  if (!token) return null
  if (token.startsWith("#")) return token
  const rgb = token.match(/rgba?\(([^)]*)\)/i)
  if (rgb) {
    const [r, g, b, a] = rgb[1].split(/[\s,/]+/).map(Number)
    if (a === 0) return "transparent"
    const hex = (n: number) =>
      Math.max(0, Math.min(255, Math.round(n || 0)))
        .toString(16)
        .padStart(2, "0")
    return `#${hex(r)}${hex(g)}${hex(b)}`
  }
  return NAMED_COLORS[token.toLowerCase()] ?? null
}

/** A CSS length in px, or null. Percentages need `of`. */
function length(value: string, fontSize: number, of?: number): number | null {
  const match = value.trim().match(/^(-?[\d.]+)(px|em|rem|%)?$/)
  if (!match) return null
  const n = Number(match[1])
  if (!Number.isFinite(n)) return null
  switch (match[2]) {
    case "em":
      return n * fontSize
    case "rem":
      return n * 16
    case "%":
      return of === undefined ? null : (n / 100) * of
    default:
      return match[2] || n === 0 ? n : null
  }
}

function sides(value: string, fontSize: number): Sides | null {
  const parts = value.trim().split(/\s+/)
  const values = parts.map((part) =>
    part === "auto" ? 0 : length(part, fontSize),
  )
  if (values.some((v) => v === null)) return null
  const [t, r = t, b = t, l = r] = values as number[]
  return [t, r, b, l]
}

function defaults(tag: string, parent: Style): Style {
  const heading = HEADINGS[tag]
  const fontSize = heading
    ? parent.fontSize * heading[0]
    : tag === "small"
      ? parent.fontSize * 0.83
      : parent.fontSize
  const em = (n: number) => n * fontSize
  const style: Style = {
    display: BLOCKS.has(tag)
      ? "block"
      : CONTROLS.has(tag)
        ? "inline-block"
        : "inline",
    row: true,
    gap: 0,
    padding: [0, 0, 0, 0],
    margin: [0, 0, 0, 0],
    fontSize,
    textAlign: parent.textAlign,
    color: parent.color,
    background: null,
    border: null,
    round: false,
    width: null,
    maxWidth: null,
    height: null,
    justify: "start",
    mono: parent.mono || tag === "pre" || tag === "code",
  }
  if (tag === "tr") style.display = "flex"
  if (heading) style.margin = [em(heading[1]), 0, em(heading[1]), 0]
  if (["p", "dl", "pre"].includes(tag)) style.margin = [em(1), 0, em(1), 0]
  if (tag === "ul" || tag === "ol") {
    style.margin = [em(1), 0, em(1), 0]
    style.padding = [0, 0, 0, 40]
  }
  if (tag === "blockquote" || tag === "figure")
    style.margin = [em(1), 40, em(1), 40]
  if (tag === "dd") style.margin = [0, 0, 0, 40]
  if (tag === "hr") style.margin = [em(0.5), 0, em(0.5), 0]
  if (tag === "fieldset") {
    style.padding = [em(0.35), em(0.75), em(0.625), em(0.75)]
    style.border = "#767676"
  }
  if (tag === "td" || tag === "th") style.padding = [1, 1, 1, 1]
  if (tag === "button") {
    style.padding = [1, 6, 1, 6]
    style.background = "#efefef"
    style.border = "#767676"
    style.textAlign = "center"
  }
  if (tag === "th") style.textAlign = "center"
  return style
}

function applyDeclarations(
  style: Style,
  declarations: [string, string][],
  parent: Style,
) {
  for (const [property, value] of declarations) {
    const v = value.toLowerCase()
    switch (property) {
      case "display":
        if (v === "none") style.display = "none"
        else if (v.includes("flex") || v.includes("grid")) {
          style.display = "flex"
          // A grid lays out cells in a row; wrapping is not modeled.
          if (v.includes("grid")) style.row = true
        } else if (v === "inline-block" || v === "inline") style.display = v
        else if (v === "block" || v === "list-item") style.display = "block"
        break
      case "flex-direction":
        style.row = !v.startsWith("column")
        break
      case "gap":
      case "column-gap":
      case "row-gap":
        style.gap = length(v.split(/\s+/)[0], style.fontSize) ?? style.gap
        break
      case "padding":
        style.padding = sides(v, style.fontSize) ?? style.padding
        break
      case "margin":
        style.margin = sides(v, style.fontSize) ?? style.margin
        break
      case "font-size":
        style.fontSize =
          length(v, parent.fontSize, parent.fontSize) ?? style.fontSize
        break
      case "font":
        style.fontSize =
          v
            .split(/\s+/)
            .map((part) => length(part.split("/")[0], parent.fontSize))
            .find((n) => n !== null) ?? style.fontSize
        break
      case "font-family":
        style.mono = /mono|courier|consol/.test(v)
        break
      case "text-align":
        if (v === "center" || v === "right" || v === "left") style.textAlign = v
        break
      case "color":
        style.color = color(v) ?? style.color
        break
      case "background":
      case "background-color":
        style.background = color(v) ?? style.background
        break
      case "border":
      case "border-top":
      case "border-bottom":
        style.border =
          /none|\b0(px)?\b/.test(v) && !/[1-9]px/.test(v)
            ? null
            : (color(v.replace(/solid|dashed|dotted|[\d.]+px/g, "")) ??
              "#767676")
        break
      case "border-radius":
        style.round = (length(v.split(/\s+/)[0], style.fontSize, 1) ?? 0) > 0
        break
      case "width":
      case "max-width":
      case "height":
      case "min-height":
        if (property === "width") style.width = v
        else if (property === "max-width") style.maxWidth = v
        else style.height = v
        break
      case "justify-content":
        style.justify = v.includes("between")
          ? "between"
          : v.includes("center")
            ? "center"
            : v.includes("end")
              ? "end"
              : "start"
        break
      default: {
        // padding-left and friends.
        const side = property.match(
          /^(padding|margin)-(top|right|bottom|left)$/,
        )
        const n = side && length(v, style.fontSize)
        if (side && n !== null && n !== undefined) {
          const index = ["top", "right", "bottom", "left"].indexOf(side[2])
          style[side[1] as "padding" | "margin"][index] = n
        }
      }
    }
  }
}

const textOf = (node: Tree.ChildNode): string =>
  "value" in node
    ? node.value
    : "childNodes" in node
      ? node.childNodes.map(textOf).join("")
      : ""

type Box = { width: number; height: number }

/** Lays out the sanitized markup of an HTML embed at the screen's width. */
export function wireframe(html: string, width: number): Wireframe {
  const { markup, buttons } = prepareHtml(html)
  const doc = parse(markup)
  const root = doc.childNodes.find(
    (node): node is Tree.Element =>
      "tagName" in node && node.tagName === "html",
  )
  const find = (name: string) =>
    root?.childNodes.find(
      (node): node is Tree.Element =>
        "tagName" in node && node.tagName === name,
    )
  const head = find("head")
  const body = find("body")
  const css = (head?.childNodes ?? [])
    .filter((node) => "tagName" in node && node.tagName === "style")
    .map(textOf)
    .join("\n")
  const rules = parseRules(css)
  const paints: Paint[] = []
  let contentWidth = width
  // Measuring a row must not recursively trigger another measurement pass
  // for every nested row. Use equal shares during the sizing pass.
  let measuring = false

  const page: Style = {
    ...defaults("div", {
      fontSize: 16,
      textAlign: "left",
      color: TEXT_COLOR,
      mono: false,
    } as Style),
  }

  const styleOf = (el: Tree.Element, parent: Style): Style => {
    const style = defaults(el.tagName, parent)
    if (el.tagName === "body") style.margin = [0, 0, 0, 0]
    for (const rule of rules)
      if (matches(rule, el)) applyDeclarations(style, rule.declarations, parent)
    const inline = attr(el, "style")
    if (inline) applyDeclarations(style, parseDeclarations(inline), parent)
    if (attr(el, "hidden") !== undefined) style.display = "none"
    return style
  }

  const font = (style: Style) => ({
    fontSize: style.fontSize,
    fontFamily: style.mono ? CASCADIA : NUNITO,
    lineHeight: LINE,
  })
  const textWidth = (text: string, style: Style) =>
    measureText(text, font(style)).width

  /** An atomic inline box: a control, or an inline-block element. */
  type Atom = {
    size: Box
    paint: (x: number, y: number) => void
  }

  function control(el: Tree.Element, style: Style, room: number): Atom | null {
    const tag = el.tagName
    const type = (attr(el, "type") ?? "text").toLowerCase()
    const lineHeight = style.fontSize * LINE
    const explicit = (value: string | null, of: number) =>
      value ? length(value, style.fontSize, of) : null
    const sized = (natural: Box): Box => ({
      width: Math.min(
        explicit(style.width, room) ?? natural.width,
        explicit(style.maxWidth, room) ?? Number.POSITIVE_INFINITY,
      ),
      height: explicit(style.height, 0) ?? natural.height,
    })
    const boxed = (
      size: Box,
      label: string,
      labelColor: string,
      fill: string,
    ) => ({
      size,
      paint: (x: number, y: number) => {
        paints.push({
          kind: "rect",
          x,
          y,
          ...size,
          fill: style.background ?? fill,
          stroke: style.border ?? "#767676",
          round: style.round || tag === "button",
        })
        if (!label) return
        const available = size.width - style.padding[1] - style.padding[3] - 2
        const fitted = clip(label, available, style)
        const labelWidth = textWidth(fitted, style)
        const left =
          tag === "button" || type === "button" || type === "submit"
            ? x + (size.width - labelWidth) / 2
            : x + Math.max(style.padding[3], 4)
        paints.push({
          kind: "text",
          x: left,
          y: y + (size.height - lineHeight) / 2,
          text: fitted,
          fontSize: style.fontSize,
          color: labelColor,
          mono: style.mono,
        })
      },
    })
    const pad = (w: number, h: number): Box => ({
      width: w + style.padding[1] + style.padding[3] + 4,
      height: h + style.padding[0] + style.padding[2] + 4,
    })
    if (
      tag === "button" ||
      (tag === "input" && /^(button|submit)$/.test(type))
    ) {
      const label = (textOf(el).trim() || attr(el, "value") || "").replace(
        /\s+/g,
        " ",
      )
      return boxed(
        sized(pad(textWidth(label, style), lineHeight)),
        label,
        style.color,
        "#efefef",
      )
    }
    if (tag === "input" && /^(checkbox|radio)$/.test(type)) {
      const on = attr(el, "checked") !== undefined
      return {
        size: { width: 17, height: 17 },
        paint: (x, y) =>
          paints.push({
            kind: "rect",
            x: x + 2,
            y: y + 2,
            width: 13,
            height: 13,
            fill: on ? "#1971c2" : "#ffffff",
            stroke: "#767676",
            round: type === "radio",
          }),
      }
    }
    if (tag === "input" && type === "range") {
      return {
        size: sized({ width: 129, height: 21 }),
        paint: (x, y) =>
          paints.push({
            kind: "rect",
            x,
            y: y + 8,
            width: sized({ width: 129, height: 21 }).width,
            height: 5,
            fill: "#c4c4c4",
            stroke: "transparent",
            round: true,
          }),
      }
    }
    if (tag === "input" || tag === "select" || tag === "textarea") {
      const value =
        tag === "select"
          ? textOf(
              el.childNodes.find(
                (option): option is Tree.Element =>
                  "tagName" in option &&
                  option.tagName === "option" &&
                  attr(option, "selected") !== undefined,
              ) ??
                el.childNodes.find(
                  (option) =>
                    "tagName" in option && option.tagName === "option",
                ) ??
                el,
            ).trim()
          : tag === "textarea"
            ? textOf(el).trim()
            : (attr(el, "value") ?? "")
      const shown = value || attr(el, "placeholder") || ""
      const natural =
        tag === "textarea"
          ? pad(textWidth("m", style) * 20, lineHeight * 2)
          : tag === "select"
            ? pad(textWidth(shown, style) + 24, lineHeight)
            : pad(textWidth("m", style) * 13, lineHeight)
      return boxed(
        sized(natural),
        shown,
        value ? style.color : "#757575",
        "#ffffff",
      )
    }
    if (tag === "progress") {
      return {
        size: sized({ width: 160, height: 16 }),
        paint: (x, y) =>
          paints.push({
            kind: "rect",
            x,
            y,
            ...sized({ width: 160, height: 16 }),
            fill: "#e9ecef",
            stroke: "transparent",
            round: true,
          }),
      }
    }
    if (tag === "img") {
      const src = attr(el, "src")
      let natural: Box | null = null
      if (src) {
        try {
          const mime = src.slice(5, src.indexOf(";"))
          natural = naturalSize(mime, dataUrlToBytes(src))
        } catch {
          natural = null
        }
      }
      const w = Number(attr(el, "width")) || natural?.width || 0
      const h =
        Number(attr(el, "height")) ||
        (natural && w ? (w * natural.height) / natural.width : 0)
      let size = sized({ width: w, height: h })
      if (size.width > room && size.width > 0)
        size = { width: room, height: (size.height * room) / size.width }
      if (!src || !size.width || !size.height) {
        const alt = attr(el, "alt") ?? ""
        return alt
          ? boxed(
              { width: textWidth(alt, style) + 20, height: lineHeight },
              alt,
              "#757575",
              "#f1f3f5",
            )
          : null
      }
      return {
        size,
        paint: (x, y) =>
          paints.push({ kind: "image", x, y, ...size, dataUrl: src }),
      }
    }
    return null
  }

  /** Text cut to fit `room`, with an ellipsis. */
  function clip(text: string, room: number, style: Style) {
    if (textWidth(text, style) <= room) return text
    const chars = Array.from(text)
    let low = 0
    let high = chars.length
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (textWidth(`${chars.slice(0, mid).join("")}…`, style) <= room)
        low = mid
      else high = mid - 1
    }
    return `${chars.slice(0, low).join("")}…`
  }

  type Token =
    | { kind: "word"; text: string; style: Style; space: boolean }
    | { kind: "atom"; atom: Atom }
    | { kind: "break" }

  /** Inline content of `nodes`, flattened into words and atomic boxes. */
  function tokens(
    nodes: Tree.ChildNode[],
    style: Style,
    room: number,
  ): Token[] {
    const out: Token[] = []
    for (const node of nodes) {
      if ("value" in node && node.nodeName === "#text") {
        const text = style.mono ? node.value : node.value.replace(/\s+/g, " ")
        const lines = style.mono ? text.split("\n") : [text]
        lines.forEach((line, i) => {
          if (i > 0) out.push({ kind: "break" })
          const words = line.split(" ")
          words.forEach((word, j) => {
            if (word)
              out.push({
                kind: "word",
                text: word,
                style,
                space: j > 0 || /^\s/.test(line),
              })
          })
          if (/\s$/.test(line) && out.at(-1)?.kind === "word")
            out.push({ kind: "word", text: "", style, space: true })
        })
        continue
      }
      if (!("tagName" in node)) continue
      const childStyle = styleOf(node, style)
      if (childStyle.display === "none") continue
      if (node.tagName === "br") {
        out.push({ kind: "break" })
        continue
      }
      const atom = control(node, childStyle, room)
      if (atom) {
        out.push({ kind: "atom", atom })
        continue
      }
      if (
        childStyle.display === "inline-block" ||
        childStyle.display === "flex"
      ) {
        out.push({ kind: "atom", atom: blockAtom(node, childStyle, room) })
        continue
      }
      out.push(...tokens(node.childNodes, childStyle, room))
    }
    return out
  }

  /** A block laid out on its own, then placed inline. */
  function blockAtom(el: Tree.Element, style: Style, room: number): Atom {
    const start = paints.length
    const box = layoutBlock(el, style, 0, 0, room, true)
    const own = paints.splice(start)
    return {
      size: box,
      paint: (x, y) => {
        for (const paint of own)
          paints.push({ ...paint, x: paint.x + x, y: paint.y + y })
      },
    }
  }

  /** Lays out inline tokens in lines; returns the height used. */
  function layoutInline(
    list: Token[],
    style: Style,
    x: number,
    y: number,
    width: number,
  ): { width: number; height: number } {
    type Placed = { token: Token; x: number; width: number; height: number }
    const lines: Placed[][] = [[]]
    let cursor = 0
    let widest = 0
    for (const token of list) {
      if (token.kind === "break") {
        lines.push([])
        cursor = 0
        continue
      }
      const line = lines[lines.length - 1]
      const space =
        token.kind === "word" && token.space && line.length
          ? textWidth(" ", token.style)
          : 0
      const size =
        token.kind === "word"
          ? {
              width: textWidth(token.text, token.style),
              height: token.style.fontSize * LINE,
            }
          : token.atom.size
      if (line.length && cursor + space + size.width > width) {
        lines.push([])
        cursor = 0
      } else cursor += space
      lines[lines.length - 1].push({ token, x: cursor, ...size })
      cursor += size.width
      widest = Math.max(widest, cursor)
    }
    let top = y
    for (const line of lines) {
      if (!line.length) {
        top += style.fontSize * LINE
        continue
      }
      const height = Math.max(...line.map((placed) => placed.height))
      const used = line.at(-1)
        ? (line.at(-1) as Placed).x + (line.at(-1) as Placed).width
        : 0
      const shift =
        style.textAlign === "center"
          ? (width - used) / 2
          : style.textAlign === "right"
            ? width - used
            : 0
      // Runs of words in one style become one text paint.
      let run: { text: string; x: number; style: Style } | null = null
      const flush = () => {
        if (run?.text.trim())
          paints.push({
            kind: "text",
            x: x + shift + run.x,
            y: top + (height - run.style.fontSize * LINE),
            text: run.text,
            fontSize: run.style.fontSize,
            color: run.style.color,
            mono: run.style.mono,
          })
        run = null
      }
      for (const placed of line) {
        const { token } = placed
        if (token.kind === "word") {
          if (run && run.style === token.style)
            run.text += `${token.space ? " " : ""}${token.text}`
          else {
            flush()
            run = { text: token.text, x: placed.x, style: token.style }
          }
        } else if (token.kind === "atom") {
          flush()
          token.atom.paint(x + shift + placed.x, top + height - placed.height)
        }
      }
      flush()
      top += height
    }
    return { width: widest, height: top - y }
  }

  /** Lays out a block and its children; returns its border box size. */
  function layoutBlock(
    el: Tree.Element,
    style: Style,
    x: number,
    y: number,
    room: number,
    shrink = false,
  ): Box {
    const [pt, pr, pb, pl] = style.padding
    const border = style.border ? 1 : 0
    const explicit = style.width
      ? length(style.width, style.fontSize, room)
      : null
    const cap = style.maxWidth
      ? length(style.maxWidth, style.fontSize, room)
      : null
    let width = Math.min(explicit ?? room, cap ?? Number.POSITIVE_INFINITY)
    const inner = Math.max(width - pl - pr - border * 2, 0)
    const backdrop = paints.length
    const contentX = x + pl + border
    let cursor = y + pt + border
    let used = 0

    if (el.tagName === "hr") {
      paints.push({
        kind: "rect",
        x,
        y,
        width,
        height: 1,
        fill: "#c4c4c4",
        stroke: "transparent",
        round: false,
      })
      return { width, height: 2 }
    }

    const children = el.childNodes.filter(
      (node) => !("tagName" in node && node.tagName === "style"),
    )
    const visible = (node: Tree.ChildNode) =>
      !(el.tagName === "details" && attr(el, "open") === undefined) ||
      ("tagName" in node && node.tagName === "summary")

    if (style.display === "flex" && style.row) {
      // A row: shrink-to-fit items when they fit, equal shares when not.
      const items = children.filter(
        (node) =>
          visible(node) &&
          ("tagName" in node
            ? styleOf(node, style).display !== "none"
            : !!textOf(node).trim()),
      )
      const gaps = style.gap * Math.max(items.length - 1, 0)
      const share = Math.max(0, inner - gaps) / Math.max(items.length, 1)
      let widths = items.map(() => share)
      let fits = false
      if (!measuring) {
        measuring = true
        const start = paints.length
        const natural = items.map((node) =>
          "tagName" in node
            ? itemBox(node, style, 0, 0, inner, true).width
            : layoutInline(tokens([node], style, inner), style, 0, 0, inner)
                .width,
        )
        paints.length = start
        measuring = false
        fits = natural.reduce((sum, w) => sum + w, gaps) <= inner
        if (fits) widths = natural
      }
      const total = widths.reduce((sum, w) => sum + w, 0) + gaps
      const free = Math.max(inner - total, 0)
      let left =
        style.justify === "center"
          ? free / 2
          : style.justify === "end"
            ? free
            : 0
      const extraGap =
        style.justify === "between" && items.length > 1
          ? free / (items.length - 1)
          : 0
      let rowHeight = 0
      items.forEach((node, index) => {
        const size =
          "tagName" in node
            ? itemBox(
                node,
                style,
                contentX + left,
                cursor,
                widths[index],
                !fits,
              )
            : layoutInline(
                tokens([node], style, widths[index]),
                style,
                contentX + left,
                cursor,
                widths[index],
              )
        rowHeight = Math.max(rowHeight, size.height)
        left += widths[index] + style.gap + extraGap
      })
      used = Math.min(total, inner)
      cursor += rowHeight
    } else {
      // Block flow: inline runs become lines; block children stack, their
      // vertical margins collapsing.
      let margin = 0
      let run: Tree.ChildNode[] = []
      const flushRun = () => {
        if (!run.length) return
        const list = tokens(run, style, inner)
        run = []
        if (!list.some((token) => token.kind !== "word" || token.text.trim()))
          return
        cursor += margin
        margin = 0
        const size = layoutInline(list, style, contentX, cursor, inner)
        used = Math.max(used, size.width)
        cursor += size.height
      }
      for (const node of children) {
        if (!visible(node)) continue
        const childStyle = "tagName" in node ? styleOf(node, style) : null
        if (
          !childStyle ||
          ["inline", "inline-block"].includes(childStyle.display) ||
          ("tagName" in node && CONTROLS.has(node.tagName))
        ) {
          run.push(node)
          continue
        }
        flushRun()
        if (childStyle.display === "none" || !("tagName" in node)) continue
        const [mt, mr, mb, ml] = childStyle.margin
        cursor += Math.max(margin, mt)
        const childRoom = Math.max(inner - ml - mr, 0)
        if (node.tagName === "li") {
          const ordered = el.tagName === "ol"
          const index = el.childNodes
            .filter((child) => "tagName" in child && child.tagName === "li")
            .indexOf(node)
          paints.push({
            kind: "text",
            x:
              contentX +
              ml -
              textWidth(ordered ? `${index + 1}. ` : "• ", childStyle),
            y: cursor + childStyle.padding[0],
            text: ordered ? `${index + 1}.` : "•",
            fontSize: childStyle.fontSize,
            color: childStyle.color,
            mono: false,
          })
        }
        const size = layoutBlock(
          node,
          childStyle,
          contentX + ml,
          cursor,
          childRoom,
          shrink && !childStyle.width,
        )
        used = Math.max(used, size.width + ml + mr)
        cursor += size.height
        margin = mb
      }
      flushRun()
      cursor += margin
    }

    if (shrink && explicit === null)
      width = Math.min(width, used + pl + pr + border * 2)
    const fixed = style.height ? length(style.height, style.fontSize) : null
    const height = Math.max(fixed ?? 0, cursor + pb + border - y)
    if (style.background || style.border)
      paints.splice(backdrop, 0, {
        kind: "rect",
        x,
        y,
        width,
        height,
        fill: style.background ?? "transparent",
        stroke: style.border ?? "transparent",
        round: style.round,
      })
    if (!measuring)
      contentWidth = Math.max(contentWidth, x + width, contentX + used)
    return { width, height }
  }

  /** A flex item: a control as itself, anything else as a block. */
  function itemBox(
    node: Tree.Element,
    parent: Style,
    x: number,
    y: number,
    room: number,
    shrink: boolean,
  ): Box {
    const style = styleOf(node, parent)
    const atom = control(node, style, room)
    if (atom) {
      atom.paint(x, y)
      return atom.size
    }
    return layoutBlock(
      node,
      { ...style, display: style.display === "flex" ? "flex" : "block" },
      x,
      y,
      room,
      shrink,
    )
  }

  if (!body)
    return {
      paints,
      buttons,
      background: "#ffffff",
      contentWidth: width,
      contentHeight: 0,
    }
  const bodyStyle = styleOf(body, page)
  const size = layoutBlock(
    body,
    {
      ...bodyStyle,
      display: bodyStyle.display === "flex" ? "flex" : "block",
      background: null,
    },
    0,
    0,
    width,
  )
  return {
    paints,
    buttons,
    background: bodyStyle.background ?? "#ffffff",
    contentWidth,
    contentHeight: size.height,
  }
}
