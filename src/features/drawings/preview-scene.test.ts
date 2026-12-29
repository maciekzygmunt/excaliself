import { expect, test } from "vitest"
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

test("a frame's name, or its default one, is cut to its frame", () => {
  const nameAt = (width: number, name?: string) =>
    previewScene([{ ...base, type: "frame", width, name }])[0].name
  expect(nameAt(400, "Quarterly planning")).toBe("Quarterly planning")
  expect(nameAt(80, "Quarterly planning")).toBe("Quarterly ...")
  expect(nameAt(5, "Quarterly planning")).toBe(" ")
  expect(nameAt(400)).toBe("Frame")
  expect(nameAt(18)).toBe("...")
})
