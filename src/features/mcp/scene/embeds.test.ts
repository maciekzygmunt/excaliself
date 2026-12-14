import { expect, test } from "vitest"
import { isStale } from "@/features/drawing-edits/apply"
import { HTML_LINK, readHtml, readLinks } from "@/features/embeds/model"
import { summarizeScene } from "../summary"
import { planEdit } from "./edit"
import { type EmbedPlacement, embedPlacement } from "./embeds"

function planEmbed(placement: EmbedPlacement) {
  return planEdit([], { ...empty, embeds: [placement] }).elements[0]
}

test("HTML proposals produce editable native embeds and preserve revision checks", () => {
  const draft = embedPlacement.parse({ x: 4, y: 10, html: "<p>Start</p>" })
  const initial = planEmbed(draft)
  expect(initial).toMatchObject({
    type: "embeddable",
    link: HTML_LINK,
    x: 4,
    y: 10,
    width: 440,
    height: 480,
  })
  expect(summarizeScene([initial])).toContain("HTML embed")
  expect(summarizeScene([initial])).not.toContain(draft.html)
  const edit = planEdit([initial], {
    add: [],
    change: [{ id: initial.id, html: "<h1>After</h1>" }],
    remove: [],
  })
  expect(readHtml(edit.elements[0])).toBe("<h1>After</h1>")
  expect(readHtml(initial)).toBe(draft.html)
  expect(isStale([initial], edit.base)).toBe(false)
  expect(isStale([{ ...initial, version: 2 }], edit.base)).toBe(true)
  expect(() =>
    planEdit([{ ...initial, link: "https://excaliself.com" }], {
      add: [],
      change: [{ id: initial.id, html: "text" }],
      remove: [],
    }),
  ).toThrow(/only be removed/)
})

const empty = { add: [], change: [], remove: [] }
const screen = (id: string, to?: string) =>
  embedPlacement.parse({
    id,
    html: '<button id="go">Go</button>',
    x: 0,
    y: 0,
    links: to ? [{ button: "go", to }] : [],
  })

test("MCP links follow moves but reject a deleted or converted destination at apply time", () => {
  const { elements } = planEdit([], {
    ...empty,
    embeds: [screen("home", "details"), screen("details", "home")],
  })
  const [a, b] = elements
  expect(readLinks(a)).toEqual([{ button: "go", to: b.id }])
  expect(readLinks(b)).toEqual([{ button: "go", to: a.id }])
  const plan = planEdit(elements, {
    ...empty,
    embeds: [screen("third", a.id)],
    change: [{ id: b.id, links: [{ button: "go", to: "third" }] }],
  })
  const [updated, third] = plan.elements
  expect(updated.id).toBe(b.id)
  expect(readLinks(updated)[0].to).toBe(third.id)
  expect(isStale(elements, plan.base, plan.elements)).toBe(false)
  const moved = { ...a, x: 100, version: a.version + 1 }
  expect(isStale([moved, b], plan.base, plan.elements)).toBe(false)
  expect(isStale([b], plan.base, plan.elements)).toBe(true)
  expect(
    isStale([{ ...moved, isDeleted: true }, b], plan.base, plan.elements),
  ).toBe(true)
  expect(
    isStale(
      [{ ...moved, link: "https://excaliself.com/" }, b],
      plan.base,
      plan.elements,
    ),
  ).toBe(true)
  expect(
    isStale([a, { ...b, version: b.version + 1 }], plan.base, plan.elements),
  ).toBe(true)
  const update = (patch: { html?: string; links?: [] }) =>
    planEdit(elements, { ...empty, change: [{ id: a.id, ...patch }] })
      .elements[0]
  expect(
    readLinks(update({ html: '<button id="go">Start over</button>' })),
  ).toEqual(readLinks(a))
  expect(readLinks(update({ html: "<p>No buttons</p>" }))).toEqual([])
  expect(readLinks(update({ links: [] }))).toEqual([])
})

test("MCP rejects missing buttons, ambiguous ids and invalid destinations", () => {
  const start = screen("start", "finish")
  const finish = screen("finish")
  const existing = planEmbed(finish)
  for (const embeds of [
    [start],
    [start, screen("start")],
    [screen("start", "start")],
    [{ ...start, html: "<button disabled id=go>Go</button>" }, finish],
    [
      { ...start, links: [...(start.links ?? []), ...(start.links ?? [])] },
      finish,
    ],
  ]) {
    expect(() => planEdit([], { ...empty, embeds })).toThrow()
  }
  const embeds = [screen("new", existing.id)]
  expect(() =>
    planEdit([existing], { ...empty, embeds, remove: [existing.id] }),
  ).toThrow(/destination/)
  expect(() =>
    planEdit([{ ...existing, link: "https://excaliself.com" }], {
      ...empty,
      embeds,
    }),
  ).toThrow(/destination/)
})

test("auto-layout keeps new shapes clear of screens added in the same edit", () => {
  const { elements } = planEdit([], {
    ...empty,
    embeds: [screen("home")],
    add: [{ type: "rectangle", id: "notes" }],
  })
  expect(elements[1].x).toBeGreaterThanOrEqual(elements[0].width as number)
})

test.each([{ links: [] }, { x: 120, width: 400 }])(
  "the proposal limit includes updates to existing screens %j",
  (change) => {
    const existing = planEmbed(screen("home"))
    expect(() =>
      planEdit([existing], {
        ...empty,
        embeds: Array.from({ length: 10 }, (_, i) => screen(String(i))),
        change: [{ id: existing.id, ...change }],
      }),
    ).toThrow(/up to 10 embeds/)
  },
)

test("MCP can reposition and resize screens without rewriting links in either direction", () => {
  const { elements } = planEdit([], {
    ...empty,
    embeds: [screen("home", "details"), screen("details", "home")],
  })
  const [a, b] = elements
  const geometry = { x: -30, y: 80, width: 365, height: 670 }
  const edit = planEdit(elements, {
    ...empty,
    change: [{ id: a.id, ...geometry }],
  })
  expect(edit.elements).toHaveLength(1)
  expect(edit.elements[0]).toMatchObject({
    id: a.id,
    ...geometry,
    customData: a.customData,
  })
  expect(readLinks(b)[0].to).toBe(edit.elements[0].id)
  expect(Object.keys(edit.base)).toEqual([a.id])
})

test("an MCP summary names HTML screens without including their source", () => {
  const screen = planEmbed(
    embedPlacement.parse({
      x: 1,
      y: 2,
      html: "<h1>Billing <b>details</b></h1><p>private draft</p>",
    }),
  )
  const summary = summarizeScene([screen])
  expect(summary).toContain("Billing details")
  expect(summary).not.toContain("private draft")
})

test("unpositioned screens are laid out in order beyond existing and hand-placed content", () => {
  const first = planEmbed(screen("existing"))
  const auto = (id: string, width: number) =>
    embedPlacement.parse({ id, html: "<p>Preview</p>", width })
  const { elements } = planEdit([first], {
    ...empty,
    embeds: [
      auto("a", 600),
      { ...screen("fixed"), x: 900, y: 0 },
      auto("b", 300),
    ],
    add: [{ type: "rectangle", x: 1500, y: 0, width: 400 }],
  })
  const [a, fixed, b] = elements
  expect(fixed.x).toBe(900)
  expect(a.x).toBeGreaterThan(1900)
  expect(b.x).toBeGreaterThan(Number(a.x) + 600)
  expect(b.y).toBe(a.y)
  const next = planEdit([first], { ...empty, embeds: [auto("c", 300)] })
  expect(next.elements[0].x).toBeGreaterThan(Number(first.width))
})

test("a partial screen position gives the agent an actionable error", () => {
  expect(() =>
    planEdit([], {
      ...empty,
      embeds: [embedPlacement.parse({ html: "Hello", x: 20 })],
    }),
  ).toThrow(/both x and y/)
})

test("MCP preserves only unambiguous destinations across markup edits", () => {
  const go = "<button>Go</button>"
  const back = '<button id="back">Go</button>'
  const { elements } = planEdit([], {
    ...empty,
    embeds: [
      {
        ...screen("a"),
        html: go + go + back,
        links: [
          { button: "@Go", to: "b" },
          { button: "@Go (2)", to: "c" },
          { button: "back", to: "b" },
        ],
      },
      screen("b"),
      screen("c"),
    ],
  })
  const update = (html: string) =>
    readLinks(
      planEdit(elements, { ...empty, change: [{ id: elements[0].id, html }] })
        .elements[0],
    )
  expect(update(go + go + back)).toHaveLength(3)
  expect(update(go + back)).toEqual([{ button: "back", to: elements[1].id }])
})
