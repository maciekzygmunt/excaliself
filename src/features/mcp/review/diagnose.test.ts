import { expect, test } from "vitest"
import { buildScene } from "../scene/build"
import type { ElementSkeleton } from "../scene/skeleton"
import { diagnose as collect } from "./diagnose"

const diagnose = (elements: Record<string, unknown>[], focus?: Set<string>) =>
  collect(elements, focus, Infinity).issues

const scene = (elements: ElementSkeleton[]) =>
  buildScene({ elements, clusters: [], direction: "TB" })

const kinds = (elements: Record<string, unknown>[], focus?: Set<string>) =>
  diagnose(elements, focus).map((issue) => issue.kind)

test("an auto-laid-out diagram with labels, arrows and a group box is clean", () => {
  const elements = buildScene({
    elements: [
      { type: "rectangle", id: "a", label: "Web app" },
      { type: "rectangle", id: "b", label: "API" },
      { type: "ellipse", id: "c", label: "Postgres database" },
      { type: "arrow", from: "a", to: "b", label: "REST" },
      { type: "arrow", from: "b", to: "c" },
    ],
    clusters: [
      { id: "backend", label: "Backend", parent: null, members: ["b", "c"] },
    ],
    direction: "LR",
  })
  expect(diagnose(elements)).toEqual([])
})

test("shapes overlapping by accident are flagged, one inside another is not", () => {
  const elements = scene([
    { type: "rectangle", x: 0, y: 0, width: 200, height: 100 },
    { type: "rectangle", x: 150, y: 50, width: 200, height: 100 },
    { type: "rectangle", x: 500, y: 0, width: 300, height: 300 },
    { type: "rectangle", x: 550, y: 50, width: 100, height: 100 },
    { type: "text", x: 560, y: 200, text: "Inside" },
  ])
  const issues = diagnose(elements)
  expect(issues.map((issue) => issue.kind)).toEqual(["overlap"])
  expect(issues[0].ids.sort()).toEqual([elements[0].id, elements[1].id].sort())
})

test("text spilling out of a shape is an overflow", () => {
  const elements = scene([
    { type: "rectangle", x: 0, y: 0, width: 160, height: 60 },
    { type: "text", x: 10, y: 20, text: "A note far too long for its box" },
  ])
  expect(kinds(elements)).toEqual(["text-overflow"])
})

test("a label bigger than its shape is an overflow", () => {
  const [box, label] = scene([
    { type: "rectangle", x: 0, y: 0, width: 200, label: "Fits" },
  ])
  expect(kinds([box, label])).toEqual([])
  expect(kinds([{ ...box, width: 30 }, label])).toEqual(["text-overflow"])
})

test("an arrow through a shape it doesn't join is flagged, unless they're grouped", () => {
  const elements = scene([
    { type: "rectangle", id: "a", x: 0, y: 0 },
    { type: "rectangle", id: "middle", x: 250, y: 0 },
    { type: "rectangle", id: "b", x: 500, y: 0 },
    { type: "arrow", from: "a", to: "b" },
  ])
  const issues = diagnose(elements)
  expect(issues.map((issue) => issue.kind)).toEqual(["arrow-crosses-shape"])
  expect(issues[0].ids).toEqual([elements[3].id, elements[1].id])
  const grouped = elements.map((element, index) =>
    index === 1 || index === 3 ? { ...element, groupIds: ["g"] } : element,
  )
  expect(kinds(grouped)).toEqual([])
})

test("an unattached arrow pointing into a shape is not crossing it", () => {
  const elements = scene([
    { type: "rectangle", x: 0, y: 0, width: 200, height: 100 },
    { type: "arrow", start: [-100, 50], end: [100, 50] },
  ])
  expect(kinds(elements)).toEqual([])
})

test("anything under an HTML screen is hidden; a frame around it is not", () => {
  const screen = {
    id: "screen",
    type: "embeddable",
    x: 100,
    y: 100,
    width: 300,
    height: 300,
  }
  const [under, frame] = scene([
    { type: "rectangle", x: 150, y: 150, width: 80, height: 60 },
    { type: "rectangle", x: 80, y: 80, width: 340, height: 340 },
  ])
  expect(kinds([screen, under])).toEqual(["hidden-under-screen"])
  expect(kinds([frame, screen])).toEqual([])
})

test("with a focus, only issues touching it count", () => {
  const elements = scene([
    { type: "rectangle", x: 0, y: 0, width: 200, height: 100 },
    { type: "rectangle", x: 150, y: 50, width: 200, height: 100 },
    { type: "rectangle", x: 600, y: 0, width: 100, height: 100 },
  ])
  expect(kinds(elements, new Set([elements[2].id]))).toEqual([])
  expect(kinds(elements, new Set([elements[1].id]))).toEqual(["overlap"])
})

test("two shapes in the exact same spot overlap", () => {
  const elements = scene([
    { type: "rectangle", x: 0, y: 0, label: "Web" },
    { type: "rectangle", x: 0, y: 0, label: "API" },
  ])
  expect(kinds(elements)).toEqual(["overlap"])
})

test("the later screen covers the earlier one regardless of focus", () => {
  const box = { type: "embeddable", x: 0, y: 0, width: 300, height: 200 }
  const screens = [
    { ...box, id: "back" },
    { ...box, id: "front", x: 220 },
  ]
  for (const focus of [undefined, new Set(["back"]), new Set(["front"])]) {
    expect(diagnose(screens, focus)[0].ids).toEqual(["back", "front"])
  }
})

test("a long arrow reports the crossing at the obstacle", () => {
  const [issue] = diagnose([
    { type: "rectangle", id: "box", x: 100, y: 0, width: 40, height: 100 },
    {
      type: "arrow",
      id: "edge",
      x: 0,
      y: 50,
      points: [
        [0, 0],
        [1000, 0],
      ],
    },
  ])
  expect(issue.at).toEqual([104, 50])
})

test("a rotated arrow only crosses obstacles on its rendered path", () => {
  const box = { type: "rectangle", width: 40, height: 40 }
  const issues = diagnose(
    [
      {
        type: "arrow",
        id: "edge",
        x: 0,
        y: 0,
        width: 200,
        height: 0,
        angle: Math.PI / 2,
        roughness: 0,
        points: [
          [0, 0],
          [200, 0],
        ],
      },
      { ...box, id: "hit", x: 80, y: -70 },
      { ...box, id: "clear", x: 30, y: -20 },
    ],
    new Set(["hit", "clear"]),
  )
  expect(issues).toEqual([
    { kind: "arrow-crosses-shape", ids: ["edge", "hit"], at: [100, -66] },
  ])
})

test("a dense scene keeps the first findings in order and counts every other one", () => {
  const elements = Array.from({ length: 10 }, (_, i) => ({
    type: "rectangle",
    id: String(i),
    x: 0,
    y: 0,
    width: 100,
    height: 100,
  }))
  const all = diagnose(elements)
  expect(all).toHaveLength(45)
  expect(collect(elements, undefined, 20)).toEqual({
    issues: all.slice(0, 20),
    moreIssues: 25,
  })
  expect(collect(elements, new Set(["9"]), 0)).toEqual({
    issues: [],
    moreIssues: 9,
  })
})
