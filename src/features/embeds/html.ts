import {
  parse,
  serializeOuter,
  type DefaultTreeAdapterTypes as Tree,
} from "parse5"
import { type EmbedLink, readHtml } from "./model"

/** The tags an HTML embed keeps; others are dropped with their content. */
export const allowedTags = new Set(
  "a article aside b blockquote br button caption code dd details div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr i img input label legend li main mark nav ol optgroup option p pre progress section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul".split(
    " ",
  ),
)
const attrs = new Set(
  "alt checked class colspan dir disabled for height hidden id lang max maxlength min multiple name open placeholder readonly required role rowspan selected step style title type value width".split(
    " ",
  ),
)
const base =
  "html{height:100%}html,body{margin:0;width:100%;min-height:100%;background:white;color:#1c1c24;font:16px system-ui,sans-serif}*{box-sizing:border-box}button,summary,a[role=link],input[type=button],input[type=submit]{cursor:pointer}input,button,textarea,select{font:inherit}"

const attr = (el: Tree.Element, name: string) =>
  el.attrs.find((a) => a.name === name)?.value

function text(el: Tree.Element): string {
  return el.childNodes
    .map((child) =>
      "value" in child ? child.value : "tagName" in child ? text(child) : "",
    )
    .join("")
}

function cleanAttributes(el: Tree.Element) {
  const tag = el.tagName
  el.attrs = el.attrs.filter(({ name, value }) => {
    return (
      attrs.has(name) ||
      /^aria-[a-z-]+$/.test(name) ||
      (tag === "img" &&
        name === "src" &&
        /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value))
    )
  })
  if (
    tag === "input" &&
    !/^(text|button|radio|checkbox|number|range|date|search|color|submit)$/i.test(
      attr(el, "type") ?? "text",
    )
  ) {
    el.attrs = el.attrs.filter(
      (a) => !["type", "value", "disabled"].includes(a.name),
    )
    el.attrs.push(
      { name: "type", value: "text" },
      { name: "disabled", value: "" },
    )
  }
  if (["form", "input", "textarea"].includes(tag))
    el.attrs.push({ name: "autocomplete", value: "off" })
}

// Assign stable suffixes in document order, even when a label already
// contains a suffix. Remember the next number for long lists of duplicates.
export function uniqueNames() {
  const counts = new Map<string, number>()
  return (base: string) => {
    let n = counts.get(base) ?? 0
    let name = base
    if (n) {
      do {
        name = `${base} (${++n})`
      } while (counts.has(name))
      counts.set(name, 1)
    }
    counts.set(base, n || 1)
    return name
  }
}

// The editor and the MCP planner must agree on which controls survive
// filtering. Parse as data in both places, without loading any resources.
function cleanHtml(source: string) {
  const doc = parse(source)
  const root = doc.childNodes.find(
    (node): node is Tree.Element =>
      "tagName" in node && node.tagName === "html",
  )
  const body = root?.childNodes.find(
    (node): node is Tree.Element =>
      "tagName" in node && node.tagName === "body",
  )
  const styles = [base]
  const buttons: { key: string; label: string }[] = []
  const uniqueKey = uniqueNames()
  const stableKeys = new Map<string, "id" | "label">()
  let title: string | undefined
  let remaining = 5000
  function clean(el: Tree.Element, depth: number, disabled: boolean) {
    cleanAttributes(el)
    const inactive =
      disabled ||
      attr(el, "hidden") !== undefined ||
      attr(el, "disabled") !== undefined
    el.childNodes = el.childNodes.filter((child) => {
      if (depth >= 64 || --remaining < 0) return false
      if ("value" in child) return true
      if (
        !("tagName" in child) ||
        child.namespaceURI !== "http://www.w3.org/1999/xhtml"
      )
        return false
      if (child.tagName === "style") styles.push(text(child))
      if (!allowedTags.has(child.tagName)) return false
      clean(child, depth + 1, inactive)
      return true
    })
    if (inactive) return
    const tag = el.tagName
    if (["h1", "h2", "h3", "summary"].includes(tag))
      title ||= text(el).trim().slice(0, 64)
    if (
      tag !== "button" &&
      tag !== "a" &&
      !(tag === "input" && /^(button|submit)$/i.test(attr(el, "type") ?? ""))
    )
      return
    const id = attr(el, "id")
    const label = (
      text(el).trim() ||
      attr(el, "aria-label") ||
      attr(el, "value") ||
      id ||
      tag
    )
      .replace(/\s+/g, " ")
      .slice(0, 100)
    const explicit = id && id.length <= 150
    const keyBase = explicit ? id : `@${label}`
    const key = uniqueKey(keyBase)
    // An ordinal is meaningful only within this revision of the markup.
    if (key === keyBase) stableKeys.set(key, explicit ? "id" : "label")
    else stableKeys.delete(keyBase)
    el.attrs.push({ name: "data-embed-button", value: String(buttons.length) })
    if (tag === "a") {
      el.attrs = el.attrs.filter((a) => a.name !== "role")
      el.attrs.push(
        { name: "role", value: "link" },
        { name: "tabindex", value: "0" },
      )
    }
    buttons.push({ key, label })
  }
  for (const node of root?.childNodes ?? []) {
    if ("tagName" in node && node.tagName === "head")
      for (const child of node.childNodes)
        if ("tagName" in child && child.tagName === "style")
          styles.push(text(child))
  }
  if (body) clean(body, 0, false)
  return { buttons, stableKeys, title, styles, body }
}

export function prepareHtml(source: string) {
  const { styles, body, ...prepared } = cleanHtml(source)
  const css = styles.join("\n").replace(/<(?=\/style)/gi, "\\3c ")
  return {
    ...prepared,
    markup: `<style>${css}</style>${body ? serializeOuter(body) : ""}`,
  }
}

// Only this fixed script may run. The frame reports a control index, never
// an element id, a URL, or any of the values entered in the form.
const bridge = `
addEventListener("submit", e => e.preventDefault());
addEventListener("click", e => {
  const button = Element.prototype.closest.call(e.target, "[data-embed-button]");
  if (!button) return;
  parent.postMessage({type:"embed-button",index:Number(button.dataset.embedButton)},"*");
});
addEventListener("keydown", e => {
  if (e.key === "Enter" && Element.prototype.matches.call(e.target, "a[data-embed-button]")) e.target.click();
});`

export function frameDocument(markup: string, interactive: boolean) {
  const nonce = interactive
    ? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("")
    : null
  const policy = `default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'${nonce ? `; script-src 'nonce-${nonce}'` : ""}`
  const script = nonce ? `<script nonce="${nonce}">${bridge}</script>` : ""
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">${script}${markup}`
}

export function embedTitle(
  element: Record<string, unknown>,
  fallback = "HTML embed",
) {
  const html = readHtml(element)
  if (!html) return null
  // Only these tags give a title, so most screens without one skip the parse.
  if (!/<(h[1-3]|summary)/i.test(html)) return fallback
  return cleanHtml(html).title?.replace(/\s+/g, " ") || fallback
}

export function survivingLinks(
  previous: string,
  html: string,
  links: EmbedLink[],
) {
  if (!links.length || previous === html) return links
  return linksBetween(
    prepareHtml(previous).stableKeys,
    prepareHtml(html).stableKeys,
    links,
  )
}

type StableKeys = ReturnType<typeof prepareHtml>["stableKeys"]

/** `survivingLinks` between two sources that are already parsed. */
export const linksBetween = (
  before: StableKeys,
  after: StableKeys,
  links: EmbedLink[],
) =>
  links.filter(
    ({ button }) =>
      before.has(button) && before.get(button) === after.get(button),
  )
