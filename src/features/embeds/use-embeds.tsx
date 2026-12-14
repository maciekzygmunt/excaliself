import { MainMenu } from "@excalidraw/excalidraw"
import type { ExcalidrawEmbeddableElement } from "@excalidraw/excalidraw/element/types"
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types"
import { useLoaderData } from "@tanstack/react-router"
import { CodeXmlIcon, PencilIcon } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { m } from "@/paraglide/messages"
import { EmbedDialog } from "./EmbedDialog"
import { embedRenderer } from "./EmbedFrame"
import { copyEmbedLinks, HTML_LINK, readHtml } from "./model"
import { saveEmbed } from "./scene"
import { embedPolicy } from "./website"

type Embed = ExcalidrawEmbeddableElement

export function useEmbeds(
  api: ExcalidrawImperativeAPI | null,
  readOnly: boolean,
) {
  const canvasRef = useRef<HTMLDivElement>(null)
  const [dialog, setDialog] = useState<Embed | "new">()
  const [selected, setSelected] = useState<Embed>()
  const origins = useLoaderData({
    from: "__root__",
    select: (data) => data.embedOrigins,
  })
  const policy = useMemo(() => embedPolicy(origins), [origins])
  const props = useMemo(
    () =>
      ({
        validateEmbeddable: policy.validateEmbeddable,
        renderEmbeddable: embedRenderer(policy, api),
        onDuplicate(next, _, { duplicateElements, origIdToDuplicateId }) {
          if (
            ![...duplicateElements.values()].some((el) => el.link === HTML_LINK)
          )
            return
          // Keep links to screens outside the selection in the same drawing.
          const available = new Set(
            next
              .filter((el) => !el.isDeleted && readHtml(el))
              .map((el) => el.id),
          )
          const destination = (id: string) => {
            const to = origIdToDuplicateId.get(id) ?? id
            return available.has(to) ? to : undefined
          }
          return next.map((el) =>
            duplicateElements.has(el.id) ? copyEmbedLinks(el, destination) : el,
          )
        },
        onLinkOpen(element, event) {
          if (element.type === "embeddable" && element.link === HTML_LINK) {
            event.preventDefault()
            if (
              !readOnly &&
              !element.locked &&
              !api?.getAppState().viewModeEnabled
            )
              setDialog(element)
          }
        },
      }) satisfies ExcalidrawProps,
    [policy, api, readOnly],
  )
  useEffect(() => {
    if (!api || readOnly) return
    return api.onChange((_, state) => {
      if (state.viewModeEnabled) {
        setSelected(undefined)
        return
      }
      // Use the same chooser from the built-in toolbar and from the menu.
      // Opening it before placement avoids creating an empty, undoable box.
      if (state.activeTool.type === "embeddable") {
        api.setActiveTool({ type: "selection" })
        setDialog("new")
        return
      }
      const ids = Object.keys(state.selectedElementIds)
      const el =
        ids.length === 1
          ? api.getSceneElementsMapIncludingDeleted().get(ids[0])
          : undefined
      if (
        el?.type !== "embeddable" ||
        el.isDeleted ||
        el.locked ||
        !policy.validateEmbeddable(el.link ?? "")
      ) {
        setSelected(undefined)
        return
      }
      setSelected(el)
      if (state.showHyperlinkPopup === "editor") {
        api.updateScene({ appState: { showHyperlinkPopup: false } })
        setDialog(el)
      }
    })
  }, [api, readOnly, policy])
  const original = dialog === "new" ? undefined : dialog
  function close() {
    setDialog(undefined)
    requestAnimationFrame(() =>
      canvasRef.current
        ?.querySelector<HTMLElement>(".excalidraw")
        ?.focus({ preventScroll: true }),
    )
  }
  return {
    props,
    canvasRef,
    menu: !readOnly && (
      <MainMenu.Item
        icon={<CodeXmlIcon className="size-4" />}
        onSelect={() => setDialog("new")}
      >
        {m.embed_add()}
      </MainMenu.Item>
    ),
    controls:
      !readOnly &&
      api &&
      (dialog ? (
        <EmbedDialog
          api={api}
          policy={policy}
          original={original}
          close={close}
          save={(content) => {
            if (!saveEmbed(api, content, original)) return false
            close()
            return true
          }}
        />
      ) : (
        selected && (
          <Button
            className="absolute bottom-16 left-1/2 z-10 -translate-x-1/2 [.excalidraw:has(.App-bottom-bar)~&]:bottom-30"
            size="sm"
            onClick={() => setDialog(selected)}
          >
            <PencilIcon />
            {m.embed_edit()}
          </Button>
        )
      )),
  }
}
