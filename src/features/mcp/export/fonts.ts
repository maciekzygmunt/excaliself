// Excalidraw's text fonts: metrics for laying out lines (from its
// common/src/font-metadata.ts), and the font files an export needs: an SVG
// embeds them, so text looks the same in any viewer, even inside an <img>; a
// PNG hands them to the rasterizer.

import { existsSync, readdirSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { FONT_FILES } from "./font-files"

type Metrics = {
  unitsPerEm: number
  ascender: number
  descender: number
  lineHeight: number
}

export type FontTarget = "svg" | "png"

type Family = {
  name: string
  metrics: Metrics
  handDrawn?: true
  /** The family name inside the font files, which the rasterizer matches. */
  fileName?: string
}

const EXCALIFONT_METRICS = {
  unitsPerEm: 1000,
  ascender: 886,
  descender: -374,
  lineHeight: 1.25,
}

/** By an element's `fontFamily` number. */
const FAMILIES: Record<number, Family> = {
  1: { name: "Virgil", metrics: EXCALIFONT_METRICS },
  2: {
    name: "Helvetica",
    metrics: {
      unitsPerEm: 2048,
      ascender: 1577,
      descender: -471,
      lineHeight: 1.15,
    },
  },
  3: {
    name: "Cascadia",
    fileName: "Cascadia Code",
    metrics: {
      unitsPerEm: 2048,
      ascender: 1900,
      descender: -480,
      lineHeight: 1.2,
    },
  },
  5: { name: "Excalifont", metrics: EXCALIFONT_METRICS, handDrawn: true },
  6: {
    name: "Nunito",
    fileName: "Nunito ExtraLight",
    metrics: {
      unitsPerEm: 1000,
      ascender: 1011,
      descender: -353,
      lineHeight: 1.25,
    },
  },
  7: {
    name: "Lilita One",
    metrics: {
      unitsPerEm: 1000,
      ascender: 923,
      descender: -220,
      lineHeight: 1.15,
    },
  },
  8: {
    name: "Comic Shanns",
    fileName: "Comic Shanns Regular",
    metrics: {
      unitsPerEm: 1000,
      ascender: 750,
      descender: -250,
      lineHeight: 1.25,
    },
  },
  9: {
    name: "Liberation Sans",
    metrics: {
      unitsPerEm: 2048,
      ascender: 1854,
      descender: -434,
      lineHeight: 1.15,
    },
  },
}

const CJK_FALLBACK = "Xiaolai"
const CJK_FALLBACK_FILE_NAME = "Xiaolai SC"
const EMOJI_FALLBACK = "Segoe UI Emoji"
export const HELVETICA = 2
const CASCADIA = 3
const COMIC_SHANNS = 8
const LIBERATION = 9

/**
 * The family a text renders in. Helvetica is a system font, so a PNG uses
 * Liberation Sans instead, as Excalidraw's own server-side export does.
 */
const familyOf = (
  fontFamily: number,
  target: FontTarget,
): Family | undefined =>
  target === "svg"
    ? FAMILIES[fontFamily]
    : fontFamily === HELVETICA
      ? FAMILIES[LIBERATION]
      : (FAMILIES[fontFamily] ?? FAMILIES[5])

/**
 * The family list a text's `font-family` gets: Excalidraw's for an SVG; the
 * names inside the font files for a PNG, which has no system emoji font.
 */
export function fontFamilyString(fontFamily: number, target: FontTarget) {
  const family = familyOf(fontFamily, target)
  if (target === "svg") {
    if (!family) return EMOJI_FALLBACK
    // A generic family comes before the emoji font, which lacks some signs.
    const generic =
      fontFamily === CASCADIA || fontFamily === COMIC_SHANNS
        ? "monospace"
        : "sans-serif"
    return family.handDrawn
      ? `${family.name}, ${CJK_FALLBACK}, ${generic}, ${EMOJI_FALLBACK}`
      : `${family.name}, ${generic}, ${EMOJI_FALLBACK}`
  }
  if (!family) return EMOJI_FALLBACK
  const name = family.fileName ?? family.name
  return family.handDrawn ? `${name}, ${CJK_FALLBACK_FILE_NAME}` : name
}

/** The line height a text without one gets. */
export const defaultLineHeight = (fontFamily: number) =>
  (FAMILIES[fontFamily] ?? FAMILIES[5]).metrics.lineHeight

/** Where the alphabetic baseline of a text's first line sits. */
export function verticalOffset(
  fontFamily: number,
  fontSize: number,
  lineHeightPx: number,
) {
  const { unitsPerEm, ascender, descender } = (
    FAMILIES[fontFamily] ?? FAMILIES[1]
  ).metrics
  const em = fontSize / unitsPerEm
  const lineGap = (lineHeightPx - em * ascender + em * descender) / 2
  return em * ascender + lineGap
}

const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}　-〿＀-￯]/u
const codePointOf = (char: string) => char.codePointAt(0) ?? 0

const decodeRanges = (ranges: string) =>
  ranges.split(",").map((run) => {
    const [start, end = start] = run.split("-")
    return [Number.parseInt(start, 36), Number.parseInt(end, 36)] as const
  })

const FILES_BY_FAMILY = new Map(
  Object.entries(FONT_FILES).map(([family, files]) => [
    family,
    files.map(([file, encoded]) => {
      const ranges = decodeRanges(encoded)
      const size = ranges.reduce(
        (sum, [start, end]) => sum + end - start + 1,
        0,
      )
      return { family, file, ranges, size }
    }),
  ]),
)

/**
 * Every font file, fewest characters first. resvg draws a whole text in a
 * fallback font that has all of its characters, so the smallest file that
 * has a missing one keeps the rest in the text's own font.
 */
const FALLBACK_FILES = [...FILES_BY_FAMILY.values()]
  .flat()
  .sort((a, b) => a.size - b.size)

type FontFile = (typeof FALLBACK_FILES)[number]

let filesByCodePoint: Map<number, FontFile[]> | undefined

/** The files that have a character, in {@link FALLBACK_FILES} order. */
function filesWith(codePoint: number) {
  if (!filesByCodePoint) {
    filesByCodePoint = new Map()
    for (const file of FALLBACK_FILES)
      for (const [start, end] of file.ranges)
        for (let covered = start; covered <= end; covered++)
          push(filesByCodePoint, covered, file)
  }
  return filesByCodePoint.get(codePoint) ?? []
}

function push<K, V>(lists: Map<K, V[]>, key: K, value: V) {
  const list = lists.get(key)
  if (list) list.push(value)
  else lists.set(key, [value])
}

const fallbackFor = (codePoint: number): FontFile | undefined =>
  filesWith(codePoint)[0]

/** Line breaks and printable ASCII, all of which the fonts have. */
const PLAIN_TEXT = /^[\r\n\x20-\x7e]*$/

/**
 * A text for the rasterizer, each character no font file has made a space,
 * or left out if invisible (a joiner): resvg stops looking for missing
 * glyphs at the first one it can't find, which blanks every later one.
 */
export const withGlyphsOnly = (text: string) =>
  PLAIN_TEXT.test(text)
    ? text
    : text.replace(/[^\r\n]/gu, (char) =>
        fallbackFor(codePointOf(char))
          ? char
          : /\p{Default_Ignorable_Code_Point}/u.test(char)
            ? ""
            : " ",
      )

/**
 * The font files texts need: per family, each file that has a glyph for at
 * least one of its characters, with those characters. A family's files come
 * most-used first, since a rasterizer takes the first file of a family name;
 * the CJK fallback comes before the families, as Excalidraw orders it. An
 * SVG leaves Helvetica, emoji and other missing characters to the viewer's
 * system fonts. A PNG takes each character its family lacks from
 * {@link fallbackFor}, whose files come first, as resvg takes a missing
 * glyph from the first file that has it.
 */
export function fontFilesFor(
  textsByFamily: Map<number, string>,
  target: FontTarget,
) {
  const wanted = new Map<string, Set<number>>()
  const add = (family: string, codePoints: Iterable<number>) => {
    const set = wanted.get(family) ?? new Set()
    for (const codePoint of codePoints) set.add(codePoint)
    wanted.set(family, set)
  }
  const cjk = new Set<number>()
  const fallbacks = new Map<FontFile, Set<number>>()
  for (const [fontFamily, text] of textsByFamily) {
    const family = familyOf(fontFamily, target)
    if (!family) continue
    const chars = new Set(text)
    add(family.name, [...chars].map(codePointOf))
    for (const char of chars) {
      const codePoint = codePointOf(char)
      if (target === "svg") {
        if (family.handDrawn && CJK.test(char)) cjk.add(codePoint)
        continue
      }
      if (filesWith(codePoint).some((file) => file.family === family.name))
        continue
      const fallback = fallbackFor(codePoint)
      if (fallback)
        fallbacks.set(
          fallback,
          (fallbacks.get(fallback) ?? new Set()).add(codePoint),
        )
    }
  }
  const families = [...wanted]
  if (cjk.size) families.unshift([CJK_FALLBACK, cjk])
  const ownFiles = families.flatMap(([family, codePoints]) => {
    const covered = new Map<FontFile, number[]>()
    for (const codePoint of codePoints)
      for (const file of filesWith(codePoint))
        if (file.family === family) push(covered, file, codePoint)
    const files = (FILES_BY_FAMILY.get(family) ?? [])
      .map((file) => ({
        family,
        file: file.file,
        codePoints: covered.get(file) ?? [],
      }))
      .sort((a, b) => b.codePoints.length - a.codePoints.length)
    // A character two files cover goes to the first; unneeded files drop.
    const taken = new Set<number>()
    return files.flatMap((entry) => {
      const own = entry.codePoints.filter((codePoint) => !taken.has(codePoint))
      for (const codePoint of own) taken.add(codePoint)
      return own.length ? [{ ...entry, codePoints: own }] : []
    })
  })
  const fallbackFiles = new Set([...fallbacks.keys()].map(({ file }) => file))
  return [
    ...FALLBACK_FILES.flatMap((fallback) => {
      const codePoints = fallbacks.get(fallback)
      return codePoints ? [{ ...fallback, codePoints: [...codePoints] }] : []
    }),
    ...ownFiles.filter(({ file }) => !fallbackFiles.has(file)),
  ]
}

/**
 * Excalidraw's font files: the built app serves them from its public assets
 * (vite.config.ts copies them there); dev and tests read the package.
 */
function findFontsDir() {
  const assets = join(process.cwd(), ".output/public/assets")
  if (existsSync(assets)) {
    const dir = readdirSync(assets).find((name) =>
      name.startsWith("excalidraw-"),
    )
    if (dir) return join(assets, dir, "fonts")
  }
  return join(
    process.cwd(),
    "node_modules/@excalidraw/excalidraw/dist/prod/fonts",
  )
}

let fontsDir: string | undefined

/** Where a woff2 file is on disk, by its path in {@link FONT_FILES}. */
export function fontPath(file: string) {
  fontsDir ??= findFontsDir()
  return join(fontsDir, file)
}

// Kept for good: every font file together is 17 MB of base64.
const base64Files = new Map<string, Promise<string>>()

function base64File(file: string) {
  let data = base64Files.get(file)
  if (!data) {
    data = readFile(fontPath(file), "base64")
    base64Files.set(file, data)
    // A failed read is retried next time.
    data.catch(() => base64Files.delete(file))
  }
  return data
}

/** The @font-face rules for the texts, each font as a data URL. */
export async function fontFaces(textsByFamily: Map<number, string>) {
  return Promise.all(
    fontFilesFor(textsByFamily, "svg").map(
      async ({ family, file, codePoints }) => {
        const data = await base64File(file)
        // Each file serves just the characters it was picked for.
        const range = codePoints
          .sort((a, b) => a - b)
          .map((codePoint) => `U+${codePoint.toString(16)}`)
          .join(",")
        return `@font-face { font-family: "${family}"; src: url(data:font/woff2;base64,${data}); unicode-range: ${range}; }`
      },
    ),
  )
}
