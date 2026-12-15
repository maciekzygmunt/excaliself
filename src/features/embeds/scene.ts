import { isNonDeletedElement, newEmbeddableElement } from "@excalidraw/element"
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw"
import type { ExcalidrawEmbeddableElement } from "@excalidraw/excalidraw/element/types"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import {
  type Content,
  embedFields,
  missingDestination,
  readEmbed,
  readHtml,
  readLinks,
} from "./model"
import { embedSize } from "./website"

export function saveEmbed(
  api: ExcalidrawImperativeAPI,
  content: Content,
  original?: ExcalidrawEmbeddableElement,
) {
  const scene = api.getSceneElementsIncludingDeleted()
  const state = api.getAppState()
  const elements = api.getSceneElementsMapIncludingDeleted()
  const previous = original && elements.get(original.id)
  if (
    state.viewModeEnabled ||
    (original &&
      (previous?.type !== "embeddable" ||
        previous.isDeleted ||
        previous.locked ||
        previous.link !== original.link ||
        previous.customData?.embedHtml !== original.customData?.embedHtml ||
        JSON.stringify(readLinks(previous)) !==
          JSON.stringify(readLinks(original))))
  )
    return false

  if (
    "html" in content &&
    missingDestination(content.links ?? [], previous, (id) => elements.get(id))
  )
    return false
  const fields = embedFields(content, previous?.customData)
  let placement: ReturnType<typeof placeEmbed> | undefined
  let embed: ExcalidrawEmbeddableElement
  if (previous?.type === "embeddable") {
    embed = newElementWith(previous, fields)
  } else {
    placement = placeEmbed(api, content)
    embed = newEmbeddableElement({
      type: "embeddable",
      ...placement.box,
      strokeColor: "transparent",
      ...fields,
    })
  }
  api.updateScene({
    elements: previous
      ? scene.map((el) => (el.id === previous.id ? embed : el))
      : [...scene, embed],
    appState: {
      selectedElementIds: { [embed.id]: true },
      activeEmbeddable: null,
      showHyperlinkPopup: false,
    },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  })
  if (placement)
    api.setViewport({
      target: placement.neighbor ? [placement.neighbor, embed] : embed,
      fit: "scale-down",
      offsets: { top: 90, bottom: 112, left: 30, right: 30 },
    })
  return true
}

// Start in the viewport. If that would cover an embed, place the new one
// beside it and keep both visible, including after several insertions.
function placeEmbed(api: ExcalidrawImperativeAPI, content: Content) {
  const state = api.getAppState()
  const { width, height } = embedSize(
    "url" in content ? content.url : undefined,
  )
  let x = state.width / 2 / state.zoom.value - state.scrollX - width / 2
  const y = state.height / 2 / state.zoom.value - state.scrollY - height / 2
  let neighbor: ExcalidrawEmbeddableElement | undefined
  const embeds = api
    .getSceneElements()
    .filter((el) => el.type === "embeddable")
    .sort((a, b) => a.x - b.x)
  for (const el of embeds) {
    if (
      el.x < x + width &&
      el.x + el.width > x &&
      el.y < y + height &&
      el.y + el.height > y
    ) {
      x = el.x + el.width + 48
      neighbor = el
    }
  }
  return { box: { x, y, width, height }, neighbor }
}

// Look up both endpoints at click time. The frame may outlive a remote
// move, a destination being deleted, or a button being relinked.
export function followButton(
  api: ExcalidrawImperativeAPI,
  sourceId: string,
  button: string,
  html: string,
) {
  const elements = api.getSceneElementsMapIncludingDeleted()
  const source = elements.get(sourceId)
  const embed = source && !source.isDeleted && readEmbed(source)
  if (!embed || embed.html !== html) return
  const link = embed.links.find((l) => l.button === button)
  if (!link) return
  const target = elements.get(link.to)
  if (
    !target ||
    !isNonDeletedElement(target) ||
    target.id === sourceId ||
    !readHtml(target)
  )
    return "missing"
  api.updateScene({
    appState: {
      selectedElementIds: { [target.id]: true },
      activeEmbeddable: { element: target, state: "active" },
      showHyperlinkPopup: false,
    },
    captureUpdate: CaptureUpdateAction.NEVER,
  })
  api.setViewport({
    target,
    fit: "contain",
    offsets: { top: 96, right: 32, bottom: 112, left: 32 },
    animation: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? false
      : { duration: 360 },
  })
  return "followed"
}
