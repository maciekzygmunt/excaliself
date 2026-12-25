import { MainMenu } from "@excalidraw/excalidraw"
import type { ExcalidrawEmbeddableElement } from "@excalidraw/excalidraw/element/types"
import type {
  AppState,
  ExcalidrawImperativeAPI,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types"
import { useLoaderData } from "@tanstack/react-router"
import { CodeXmlIcon, PencilIcon } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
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
  const [selectedId, setSelectedId] = useState<string>()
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
  const editableEmbed = useCallback(
    (id: string | undefined): Embed | undefined => {
      const el = id && api?.getSceneElementsMapIncludingDeleted().get(id)
      return el &&
        el.type === "embeddable" &&
        !el.isDeleted &&
        !el.locked &&
        policy.validateEmbeddable(el.link ?? "")
        ? el
        : undefined
    },
    [api, policy],
  )
  useEffect(() => {
    if (!api || readOnly) return
    let ids: AppState["selectedElementIds"] | undefined
    let onlyId: string | undefined
    // Runs for every frame of a drag or a pan. Only the id is state, as each
    // edit from the Room replaces the element.
    return api.onChange((_, state) => {
      if (state.viewModeEnabled) {
        setSelectedId(undefined)
        return
      }
      // Use the same chooser from the built-in toolbar and from the menu.
      // Opening it before placement avoids creating an empty, undoable box.
      if (state.activeTool.type === "embeddable") {
        api.setActiveTool({ type: "selection" })
        setDialog("new")
        return
      }
      // The same object until the selection changes.
      if (state.selectedElementIds !== ids) {
        ids = state.selectedElementIds
        const [first, second] = Object.keys(ids)
        onlyId = second === undefined ? first : undefined
      }
      const el = editableEmbed(onlyId)
      setSelectedId(el?.id)
      if (el && state.showHyperlinkPopup === "editor") {
        api.updateScene({ appState: { showHyperlinkPopup: false } })
        setDialog(el)
      }
    })
  }, [api, readOnly, editableEmbed])
  const original = dialog === "new" ? undefined : dialog
  function close() {
    setDialog(undefined)
    requestAnimationFrame(() =>
      canvasRef.current
        ?.querySelector<HTMLElement>(".excalidraw")
        ?.focus({ preventScroll: true }),
    )
  }
  // Stable, so the canvas's memoized menu can hold it.
  const menu = useMemo(
    () =>
      !readOnly && (
        <MainMenu.Item
          icon={<CodeXmlIcon className="size-4" />}
          onSelect={() => setDialog("new")}
        >
          {m.embed_add()}
        </MainMenu.Item>
      ),
    [readOnly],
  )
  return {
    props,
    canvasRef,
    menu,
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
        selectedId && (
          <Button
            className="absolute bottom-16 left-1/2 z-10 -translate-x-1/2 [.excalidraw:has(.App-bottom-bar)~&]:bottom-[calc(7.5rem+env(safe-area-inset-bottom))]"
            size="sm"
            onClick={() => setDialog(editableEmbed(selectedId))}
          >
            <PencilIcon />
            {m.embed_edit()}
          </Button>
        )
      )),
  }
}
