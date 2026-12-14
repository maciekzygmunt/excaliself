// Server-side layout sums glyph advances without kerning, so a line may
// wrap slightly earlier than it would on the canvas.
import {
  CASCADIA_WIDTHS,
  EXCALIFONT_WIDTHS,
  NUNITO_WIDTHS,
} from "./font-widths"

export const FONT_SIZE = 20
export const FONT_FAMILY = { "hand-drawn": 5, normal: 6, code: 3 }
export type Font = { fontSize: number; fontFamily: number; lineHeight?: number }

// Excalidraw uses a shorter line height for Cascadia.
export const lineHeight = (font: Font) =>
  font.lineHeight ?? (font.fontFamily === FONT_FAMILY.code ? 1.2 : 1.25)

const decode = (table: string) =>
  new Map(
    table.split(",").map((entry) => {
      const [codePoint, width] = entry.split(":").map(Number)
      return [codePoint, width] as const
    }),
  )
const excalifont = decode(EXCALIFONT_WIDTHS)
const widthsByFamily = new Map([
  [FONT_FAMILY.normal, decode(NUNITO_WIDTHS)],
  [FONT_FAMILY.code, decode(CASCADIA_WIDTHS)],
])
// Missing glyphs use fallback fonts (e.g. CJK, emoji), about 1em wide.
const FALLBACK_WIDTH = 1000

function lineWidth(line: string, font: Font): number {
  const widths = widthsByFamily.get(font.fontFamily) ?? excalifont
  let width = 0
  for (const char of line) {
    width += widths.get(char.codePointAt(0) ?? 0) ?? FALLBACK_WIDTH
  }
  return (width * font.fontSize) / 1000
}

/** Width of the widest line and height of all lines, as Excalidraw sizes text. */
export function measureText(text: string, font: Font) {
  const lines = text.split("\n")
  return {
    width: Math.max(...lines.map((line) => lineWidth(line, font))),
    height: lines.length * font.fontSize * lineHeight(font),
  }
}

/** Breaks `text` into lines no wider than `maxWidth`: at spaces, or mid-word when one word is too wide. */
export function wrapText(text: string, font: Font, maxWidth: number): string {
  return text
    .split("\n")
    .flatMap((line) => wrapLine(line, font, maxWidth))
    .join("\n")
}

function wrapLine(line: string, font: Font, maxWidth: number): string[] {
  if (lineWidth(line, font) <= maxWidth) return [line]
  const lines: string[] = []
  let current = ""
  for (const word of line.split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word
    if (lineWidth(candidate, font) <= maxWidth) {
      current = candidate
      continue
    }
    if (current) lines.push(current)
    current = ""
    // A word wider than the line is broken by character.
    for (const char of word) {
      if (current && lineWidth(current + char, font) > maxWidth) {
        lines.push(current)
        current = ""
      }
      current += char
    }
  }
  if (current) lines.push(current)
  return lines
}
