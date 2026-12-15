import { expect, test } from "vitest"
import { MAX_DRAWING_IMAGE_BYTES } from "@/features/collab/room-files"
import { type ImagePlacement, naturalSize, planImages } from "./images"
import { SceneInputError } from "./skeleton"

// Each one 3 × 2 px.
const FILES = {
  "image/png":
    "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGM4YWQEQQxwFgBJ6AcJzlK6WQAAAABJRU5ErkJggg==",
  // With Exif and Photoshop segments before the frame header.
  "image/jpeg":
    "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAA6ADAAQAAAABAAAAAgAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAgADAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A+e6KKK/Gz/Sw/9k=",
  "image/gif":
    "R0lGODdhAwACAJEAAAAAAMgyMv///wAAACH5BAQAAAAALAAAAAADAAIAAAICjF8AOw==",
  "image/webp":
    "UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoDAAIAAgA0JaACdLoAA5gA/u3O39ahGHM5v/rgP/nAf/OA/lYAAA==",
}
const LOSSLESS_WEBP = "UklGRh4AAABXRUJQVlA4TBEAAAAvAkAAAAdQmSJXpv+BiOh/AAA="
const EXTENDED_WEBP =
  "UklGRloAAABXRUJQVlA4WAoAAAAQAAAAAgAAAQAAQUxQSAcAAAAAgICAgICAAFZQOCAsAAAAkAEAnQEqAwACAAIANCWgAnS6AAOYAP7tzt/WoRhzOb/64D/5wH/zgP5WAAA="

const png = `data:image/png;base64,${FILES["image/png"]}`
const none = { fileIds: new Set<string>(), bytes: 0 }
const place = (overrides: Partial<ImagePlacement> = {}): ImagePlacement => ({
  dataUrl: png,
  x: 10,
  y: 20,
  ...overrides,
})

test("reads the pixel size of each format it supports", () => {
  for (const [mimeType, base64] of [
    ...Object.entries(FILES),
    ["image/webp", LOSSLESS_WEBP],
    ["image/webp", EXTENDED_WEBP],
  ])
    expect(naturalSize(mimeType, Buffer.from(base64, "base64"))).toEqual({
      width: 3,
      height: 2,
    })
  const svg = (attrs: string) =>
    naturalSize("image/svg+xml", Buffer.from(`<svg ${attrs}><rect/></svg>`))
  expect(svg('width="30px" height="20"')).toEqual({ width: 30, height: 20 })
  expect(svg('width="100%" viewBox="0 0 30 20"')).toEqual({
    width: 30,
    height: 20,
  })
  expect(svg("")).toBeNull()
})

test("sizes an image as given, by its aspect ratio, or capped at 1440", () => {
  const sizes = planImages(
    [
      place({ width: 50, height: 50 }),
      place({ width: 300 }),
      place({ height: 300 }),
      place({
        dataUrl: `data:image/svg+xml,${encodeURIComponent('<svg width="2880" height="1000"/>')}`,
      }),
    ],
    none,
    [],
  ).elements.map(({ width, height }) => [width, height])
  expect(sizes).toEqual([
    [50, 50],
    [300, 200],
    [450, 300],
    [1440, 500],
  ])
})

test("plans one file per image, and marks a stored image saved", () => {
  const first = planImages([place(), place({ x: 100 })], none, [])
  const [element] = first.elements
  expect(element).toMatchObject({
    type: "image",
    x: 10,
    y: 20,
    status: "pending",
    fileId: expect.stringMatching(/^[0-9a-f]{40}$/),
  })
  // One file for two placements of the same picture.
  expect(first.files).toEqual([
    { fileId: element.fileId, mimeType: "image/png", dataUrl: png },
  ])
  expect(first.changes).toEqual([
    "Add image 3 × 2 at (10, 20)",
    "Add image 3 × 2 at (100, 20)",
  ])

  // Stored: no budget used. Saved only while a live image uses the file,
  // since the Room's cleanup can drop an unused one before Apply.
  const stored = {
    fileIds: new Set([element.fileId as string]),
    bytes: MAX_DRAWING_IMAGE_BYTES,
  }
  const unused = planImages([place()], stored, [])
  expect(unused.elements[0].status).toBe("pending")
  expect(unused.files).toEqual(first.files)
  const inUse = planImages([place()], stored, [{ ...element, status: "saved" }])
  expect(inUse.elements[0].status).toBe("saved")
})

test("refuses bad images and images past the drawing's budget", () => {
  expect(() =>
    planImages(
      [
        place({ dataUrl: "data:text/plain;base64,aGk=" }),
        place({ dataUrl: "data:image/bmp;base64,Qk0=" }),
      ],
      none,
      [],
    ),
  ).toThrow(
    /images\[0\]: needs a data URL[\s\S]*images\[1\]: can't read the image's size/,
  )
  expect(() =>
    planImages(
      [place()],
      {
        fileIds: new Set(),
        bytes: MAX_DRAWING_IMAGE_BYTES - 10,
      },
      [],
    ),
  ).toThrow(SceneInputError)
})
