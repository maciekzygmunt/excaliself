import { expect, test } from "vitest"
import { wireframe } from "./wireframe"

const texts = (html: string, width = 400) =>
  wireframe(html, width).paints.flatMap((paint) =>
    paint.kind === "text" ? [paint] : [],
  )

test("text, headings and controls stack in document order", () => {
  const [title, body, button] = texts(
    "<h1>Checkout</h1><p>Total $42</p><button>Pay</button>",
  )
  expect([title.text, body.text, button.text]).toEqual([
    "Checkout",
    "Total $42",
    "Pay",
  ])
  expect(title.fontSize).toBe(32)
  expect(title.y).toBeLessThan(body.y)
  expect(body.y).toBeLessThan(button.y)
})

test("a flex row puts its items side by side, and hidden content is left out", () => {
  const [a, b] = texts(
    "<style>.row{display:flex;gap:8px}</style><div class=row><button>Back</button><button>Next</button></div><p hidden>Secret</p><p style='display:none'>Also</p>",
  )
  expect(a.y).toBe(b.y)
  expect(b.x).toBeGreaterThan(a.x)
  expect(texts("<p hidden>Secret</p><p style='display:none'>Also</p>")).toEqual(
    [],
  )
})

test("padding and wrapping grow the content past a short screen", () => {
  const { contentHeight } = wireframe(
    `<style>body{padding:24px}</style><p>${"Long policy text. ".repeat(60)}</p>`,
    300,
  )
  expect(contentHeight).toBeGreaterThan(600)
})

test("deeply nested flex rows keep their content without repeated measurement", () => {
  const html =
    "<style>div{display:flex}</style>" +
    "<div>".repeat(32) +
    "<button>Back</button><button>Next</button>" +
    "</div>".repeat(32)
  expect(texts(html).map((paint) => paint.text)).toEqual(["Back", "Next"])
})

test("an unbroken word can overflow horizontally", () => {
  expect(
    wireframe(`<p>${"w".repeat(90)}</p>`, 300).contentWidth,
  ).toBeGreaterThan(300)
})

test("a descendant selector cannot hide unrelated text", () => {
  expect(
    texts(
      "<style>.modal .label { display:none }</style><p class=label>Visible</p>",
    ).map((p) => p.text),
  ).toEqual(["Visible"])
})
