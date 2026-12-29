import { expect, test } from "vitest"
import { renderSvg } from "./svg"
import { options, PNG, scene, text } from "./svg-fixture"

test("embeds the fonts its text uses, CJK fallback first", async () => {
  const result = await renderSvg(
    [
      text({ id: "a", x: 0, y: 0, text: "Hi ą 漢" }),
      text({ id: "b", x: 0, y: 50, text: "Frame-like", fontFamily: 2 }),
    ],
    new Map(),
    options,
  )
  const faces = [
    ...(result?.svg ?? "").matchAll(
      /font-family: "([^"]+)"; src: url\(data:font\/woff2;base64,[^)]+\); unicode-range: ([^;]+);/g,
    ),
  ].map(([, family, range]) => `${family} ${range}`)
  // Helvetica is left to the system; each character comes from one file.
  expect(faces).toEqual([
    "Xiaolai U+6f22",
    "Excalifont U+20,U+48,U+69",
    "Excalifont U+105",
  ])
})

test("a PNG gets the font of an embed's placeholder label", async () => {
  const result = await renderSvg(
    [{ id: "embed", type: "embeddable", x: 0, y: 0, width: 300, height: 150 }],
    new Map(),
    { ...options, target: "png" },
  )
  expect(result?.fontFiles).toEqual(["Liberation/LiberationSans-Regular.woff2"])
})

test("a cropped, rounded image is clipped over its visible part", async () => {
  const result = await renderSvg(
    [
      {
        id: "photo",
        type: "image",
        x: 0,
        y: 0,
        width: 100,
        height: 50,
        fileId: "file1",
        roundness: { type: 3 },
        crop: {
          x: 40,
          y: 20,
          width: 100,
          height: 50,
          naturalWidth: 200,
          naturalHeight: 100,
        },
      },
    ],
    new Map([["file1", { mimeType: "image/png", dataURL: PNG }]]),
    options,
  )
  // The rounded clip and the crop mask cover the same rectangle.
  const mask = result?.svg.match(
    /<mask id="mask-image-crop-photo"[^>]*><rect x="(\d+)" y="(\d+)"/,
  )
  const clip = result?.svg.match(
    /<clipPath id="image-clipPath-photo"[^>]*><rect x="(\d+)" y="(\d+)"/,
  )
  expect(mask?.slice(1)).toEqual(["40", "20"])
  expect(clip?.slice(1)).toEqual(mask?.slice(1))
})

test("crops of one image share its data", async () => {
  const crop = { width: 1, height: 1, naturalWidth: 2, naturalHeight: 2 }
  const photo = { type: "image", y: 0, width: 50, height: 50, fileId: "file1" }
  const result = await renderSvg(
    [
      { ...photo, id: "a", x: 0, crop: { ...crop, x: 0, y: 0 } },
      { ...photo, id: "b", x: 60, crop: { ...crop, x: 1, y: 1 } },
      { ...photo, id: "whole", x: 120 },
    ],
    new Map([["file1", { mimeType: "image/png", dataURL: PNG }]]),
    options,
  )
  expect(result?.svg.split(PNG)).toHaveLength(2)
  for (const id of ["a", "b"])
    expect(result?.svg).toContain(
      `<svg id="crop-${id}"><use href="#image-file1" width="100" height="100">`,
    )
})

test("an embed in a frame is clipped to the frame", async () => {
  const result = await renderSvg(
    [
      { id: "frame", type: "frame", x: 0, y: 0, width: 100, height: 100 },
      {
        id: "embed",
        type: "embeddable",
        x: 50,
        y: 50,
        width: 100,
        height: 100,
        frameId: "frame",
      },
    ],
    new Map(),
    options,
  )
  expect(result?.svg).toMatch(
    /<g clip-path="url\(#clip-frame\)"><g [^>]*stroke-linecap="round"/,
  )
})

test("applies the export options", async () => {
  const box = [{ ...scene[0], boundElements: null }]
  const plain = await renderSvg(box, new Map(), { ...options, padding: 0 })
  const styled = await renderSvg(box, new Map(), {
    ...options,
    padding: 0,
    darkMode: true,
    background: false,
    scale: 2,
  })
  expect(plain?.svg).toMatch(/<rect x="0" y="0" [^>]*fill="#ffffff"/)
  expect(plain?.svg).not.toContain("filter=")
  expect(styled?.svg).not.toMatch(/fill="#ffffff"/)
  expect(styled?.svg).toContain('filter="invert(93%) hue-rotate(180deg)"')
  // Scale grows the size, not the viewBox.
  expect(styled?.width).toBeCloseTo((plain?.width ?? 0) * 2)
  expect(styled?.svg).toContain(
    `viewBox="0 0 ${plain?.width} ${plain?.height}"`,
  )
})

test("an empty or all-deleted scene has nothing to draw", async () => {
  expect(await renderSvg([], new Map(), options)).toBeNull()
  expect(
    await renderSvg([{ ...scene[0], isDeleted: true }], new Map(), options),
  ).toBeNull()
})

test("inline embed placeholders use escaped titles, never the source or marker", async () => {
  const result = await renderSvg(
    [
      {
        id: "embed",
        type: "embeddable",
        x: 0,
        y: 0,
        width: 300,
        height: 150,
        link: "#HTML",
        customData: { embedHtml: "<h2>One &amp; two</h2><p>hidden draft</p>" },
      },
    ],
    new Map(),
    options,
  )
  expect(result?.svg).toContain("One &amp; two")
  expect(result?.svg).not.toContain("#HTML")
  expect(result?.svg).not.toContain("hidden draft")
})
