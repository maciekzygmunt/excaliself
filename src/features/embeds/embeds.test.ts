// @vitest-environment jsdom
import { expect, test } from "vitest"
import { embedRenderer } from "./EmbedFrame"
import { frameDocument, prepareHtml, survivingLinks } from "./html"
import {
  copyEmbedLinks,
  HTML_LIMIT,
  HTML_LINK,
  readHtml,
  readLinks,
} from "./model"
import { embedPolicy, websiteUrl } from "./website"

const htmlDocument = (html: string) =>
  frameDocument(prepareHtml(html).markup, false)

test("the chooser accepts a hostname but the canvas needs an absolute, allowed link", () => {
  const policy = embedPolicy(["https://docs.example.org:8443"])
  expect(websiteUrl(" excaliself.com/docs ")?.href).toBe(
    "https://excaliself.com/docs",
  )
  expect(websiteUrl("excaliself.com/?from=https://example.com")?.origin).toBe(
    "https://excaliself.com",
  )
  expect(policy.provider("https://excaliself.com/")).toBe("website")
  expect(policy.provider("https://www.excaliself.com/docs")).toBe("website")
  expect(policy.provider("https://docs.example.org:8443/path?q=1")).toBe(
    "website",
  )
  expect(policy.provider("https://www.youtube.com/watch?v=123")).toBe("native")
  expect(policy.provider("https://figma.com/file/123")).toBe("native")
  expect(policy.validateEmbeddable(HTML_LINK)).toBe(true)
  for (const link of [
    "excaliself.com",
    "//excaliself.com",
    "/draw/1",
    "https://docs.example.org",
    "https://excaliself.com.evil.example",
    "https://excaliself.com:444/",
    "http://excaliself.com/",
    "https://foo@excaliself.com/",
    "javascript:alert(1)",
    "data:text/html,test",
    "https://other.example.org:8443",
    "https://evil.example/?url=https://excaliself.com",
  ]) {
    expect(policy.validateEmbeddable(link), link).toBe(false)
  }
})
test("inline source is bounded and only read for HTML embeds", () => {
  const el = {
    type: "embeddable",
    link: HTML_LINK,
    customData: { embedHtml: "<p>Hi</p>" },
  }
  expect(readHtml(el)).toBe("<p>Hi</p>")
  expect(readHtml({ ...el, type: "image" })).toBeNull()
  expect(readHtml({ ...el, link: "https://excaliself.com" })).toBeNull()
  for (const embedHtml of [false, null, "  ", "a".repeat(HTML_LIMIT + 1)])
    expect(readHtml({ ...el, customData: { embedHtml } })).toBeNull()
})
test("inline frames retain CSS and controls without scripts, navigation or network attributes", () => {
  const source =
    htmlDocument(`<meta http-equiv="refresh" content="0;url=https://example.com">
 <base href="https://example.com"><style>p{color:red}</style>
 <form action="https://example.com"><input type="file"><input type="password" value="secret">
 <button formaction="https://example.com" onclick="alert(1)">Go</button></form>
 <a href="javascript:alert(1)" target="_top">Link</a>
 <svg><script>alert(1)</script></svg><iframe srcdoc="x"></iframe>
 <img src="https://example.com" onerror="alert(1)"><script>alert(1)</script>
 <details open><summary>Test</summary><input type="checkbox" checked></details>`)
  const doc = document.implementation.createHTMLDocument("")
  doc.documentElement.innerHTML = source
  expect(
    doc.querySelector(
      "script,iframe,meta[http-equiv=refresh],svg,base,[onclick],[onerror],[href],[target],[src],[action],[formaction]",
    ),
  ).toBeNull()
  expect(doc.querySelectorAll("input:disabled")).toHaveLength(2)
  expect(doc.querySelector("details[open] input:checked")).toBeTruthy()
  expect(source).toContain("default-src 'none'")
  expect(source).toContain("form-action 'none'")
  expect(source).toContain("p{color:red}")
  expect(source).not.toContain("secret")
})
test("form control ids remain usable as button keys", () => {
  const { buttons } = prepareHtml(
    '<form><button id="attributes">Next</button><button id="childNodes">Back</button></form>',
  )
  expect(buttons.map((b) => b.key)).toEqual(["attributes", "childNodes"])
})

test("control keys use ids or labels and distinguish repeated controls", () => {
  const prepared =
    prepareHtml(`<h1>Overview</h1><button id="start"><b>Go</b> now</button>
 <button>Go</button><button>Go</button><input type="submit" value="Pay"><a href="/">Back</a>
 <button disabled>Disabled</button><div hidden><button>Hidden</button></div><script><button>Fake</button></script>`)
  expect(prepared.title).toBe("Overview")
  expect(prepared.buttons).toEqual([
    { key: "start", label: "Go now" },
    { key: "@Go", label: "Go" },
    { key: "@Go (2)", label: "Go" },
    { key: "@Pay", label: "Pay" },
    { key: "@Back", label: "Back" },
  ])
  expect(prepared.markup).not.toContain("href=")
  expect(
    prepareHtml('<button id="start">New label</button>').buttons[0].key,
  ).toBe("start")
})

test("only linked frames include the nonce-bound click listener", () => {
  const { markup } = prepareHtml(
    '<button onclick="evil()" data-embed-button="17">Next</button><script>evil()</script>',
  )
  const src = frameDocument(markup, true)
  expect(src).not.toContain("evil()")
  expect(src).toContain('data-embed-button="0"')
  expect(src).not.toContain('data-embed-button="17"')
  const nonce = src.match(/script-src 'nonce-([a-f0-9]{32})'/)?.[1]
  expect(nonce).toBeTruthy()
  expect(src).toContain(`<script nonce="${nonce}">`)
  expect(frameDocument(markup, true)).not.toBe(src)
  expect(frameDocument(markup, false)).not.toContain("<script")
})

test("duplicating linked screens only redirects destinations copied together", () => {
  const source = {
    type: "embeddable",
    link: HTML_LINK,
    customData: {
      embedHtml: "<button id=next>Next</button><button id=back>Back</button>",
      embedLinks: [
        { button: "next", to: "second" },
        { button: "back", to: "home" },
      ],
    },
  }
  const copies = new Map([["second", "second-copy"]])
  const copy = copyEmbedLinks(source, (id) => copies.get(id) ?? id)
  expect(readLinks(copy)).toEqual([
    { button: "next", to: "second-copy" },
    { button: "back", to: "home" },
  ])
  expect(readLinks(source)[0].to).toBe("second")
  expect(copyEmbedLinks(source, (id) => id)).toEqual(source)
})

test("repeated buttons do not take a key already used by an explicit suffix", () => {
  const { buttons } = prepareHtml(
    "<button>Go</button><button>Go (2)</button><button>Go</button><button>Go</button>",
  )
  expect(buttons.map((b) => b.key)).toEqual([
    "@Go",
    "@Go (2)",
    "@Go (3)",
    "@Go (4)",
  ])
})

test("style blocks keep CSS range comparisons", () => {
  const css = "@media (width < 400px) { button { color: red } }"
  const { markup } = prepareHtml(`<style>${css}</style><button>Next</button>`)
  expect(markup).toContain(css)
  expect(markup.match(/<\/style>/gi)).toHaveLength(1)
})

test("an explicit button id cannot inherit a link from an identical generated key", () => {
  const named = '<button id="@Go">Checkout</button>'
  const anonymous = "<button>Go</button>"
  const links = [{ button: "@Go", to: "checkout" }]
  expect(survivingLinks(named, anonymous, links)).toEqual([])
  expect(survivingLinks(anonymous, named, links)).toEqual([])
})

test("an imported embed whose data isn't an object shows as invalid", () => {
  const render = embedRenderer(embedPolicy([]), null)
  const embed = { id: "a", link: HTML_LINK, customData: "junk" }
  const shown = render(embed as never, {} as never)
  expect(shown).toMatchObject({ props: { role: "status" } })
})
