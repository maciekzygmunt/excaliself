import { Popover } from "@base-ui/react/popover"
import { useMatchRoute } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { useSidebar } from "@/components/ui/sidebar"
import { useIsApplePlatform } from "@/hooks/use-is-apple-platform"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { useActiveSpace } from "./ActiveSpace"

type Step = {
  id: "spaces" | "search" | "new-drawing" | "share"
  /** Home steps point into the sidebar; the Share step waits for a drawing. */
  route: "/draw" | "/draw/$id"
  // Message functions, called at render so they follow the locale.
  title: () => string
  body: (keys: { palette: string }) => string
  /** For touch screens, when the body mentions a key. */
  touchBody?: () => string
  /** Label of a main button that clicks the target, in place of Next. */
  tryLabel?: () => string
  side: "right" | "bottom"
}

export const TOUR_STEPS: Step[] = [
  {
    id: "spaces",
    route: "/draw",
    title: m.tour_spaces_title,
    body: () => m.tour_spaces_body(),
    side: "right",
  },
  {
    id: "search",
    route: "/draw",
    title: m.tour_search_title,
    body: ({ palette }) => m.tour_search_body({ palette }),
    touchBody: m.tour_search_body_touch,
    side: "right",
  },
  {
    id: "new-drawing",
    route: "/draw",
    title: m.tour_new_drawing_title,
    body: () => m.tour_new_drawing_body(),
    touchBody: m.tour_new_drawing_body_touch,
    tryLabel: m.tour_new_drawing_try,
    side: "right",
  },
  {
    id: "share",
    route: "/draw/$id",
    title: m.tour_share_title,
    body: () => m.tour_share_body(),
    side: "bottom",
  },
]

type Progress = Step["id"] | "done"

const storageKey = (userId: string) => `excaliself:tour:${userId}`

// localStorage can throw (privacy modes). With no storage the tour would
// restart on every load, so it does not show.
function readProgress(userId: string): Progress {
  try {
    return (
      (localStorage.getItem(storageKey(userId)) as Progress | null) ?? "spaces"
    )
  } catch {
    return "done"
  }
}
function writeProgress(userId: string, progress: Progress) {
  try {
    localStorage.setItem(storageKey(userId), progress)
  } catch {}
}

/**
 * The first-visit tour: three steps on Home, then the Share button in the
 * first drawing the member opens. Progress is kept per account in this
 * browser, so a reload resumes it.
 */
export function FirstVisitTour({ userId }: { userId: string }) {
  const [progress, setProgress] = useState<Progress | null>(null)
  const { isMobile, state } = useSidebar()
  const matchRoute = useMatchRoute()
  const { activeSpace } = useActiveSpace()
  const isApple = useIsApplePlatform()
  const primaryRef = useRef<HTMLButtonElement>(null)

  useEffect(() => setProgress(readProgress(userId)), [userId])

  // With Team hidden there is only one space to explain.
  const steps = activeSpace
    ? TOUR_STEPS
    : TOUR_STEPS.filter((s) => s.id !== "spaces")
  const index = Math.max(
    0,
    steps.findIndex((s) => s.id === progress),
  )
  const step = progress && progress !== "done" ? steps[index] : null
  const visible =
    step !== null &&
    !isMobile &&
    matchRoute({ to: step.route }) !== false &&
    (step.route !== "/draw" || state === "expanded")
  const target = useTourTarget(visible ? `[data-tour="${step.id}"]` : null)

  const save = (next: Progress) => {
    writeProgress(userId, next)
    setProgress(next)
  }
  const advance = () => save(steps[index + 1]?.id ?? "done")

  // Using the highlighted control counts as Next.
  useEffect(() => {
    const element = target?.element
    if (!element) return
    element.addEventListener("click", advance)
    return () => element.removeEventListener("click", advance)
  })

  if (!step || !target) return null
  const last = index === steps.length - 1

  return (
    <Popover.Root
      open
      onOpenChange={(_open, details) => {
        if (details.reason === "escape-key") save("done")
      }}
    >
      <Popover.Portal>
        <Spotlight rect={target.rect} />
        <Popover.Positioner
          anchor={target.element}
          side={step.side}
          align={step.side === "right" ? "start" : "end"}
          sideOffset={14}
          collisionPadding={12}
          className="isolate z-50 outline-none"
        >
          <Popover.Popup
            initialFocus={primaryRef}
            className="w-72 origin-(--transform-origin) rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-popover outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 motion-reduce:animate-none"
          >
            <Popover.Arrow className="size-2.5 rotate-45 border-border bg-popover data-[side=bottom]:-top-[5.5px] data-[side=bottom]:border-t data-[side=bottom]:border-l data-[side=right]:-left-[5.5px] data-[side=right]:border-b data-[side=right]:border-l" />
            <div className="flex items-baseline justify-between gap-3">
              <Popover.Title className="text-sm font-medium">
                {step.title()}
              </Popover.Title>
              <span className="font-mono text-[10px] whitespace-nowrap tabular-nums text-muted-foreground/70">
                {m.tour_progress({ step: index + 1, total: steps.length })}
              </span>
            </div>
            <Popover.Description className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              <span className={cn(step.touchBody && "pointer-coarse:hidden")}>
                {step.body({ palette: isApple ? "⌘K" : "Ctrl+K" })}
              </span>
              {step.touchBody && (
                <span className="hidden pointer-coarse:inline">
                  {step.touchBody()}
                </span>
              )}
            </Popover.Description>
            <div className="mt-4 flex items-center justify-between">
              {/* -ml-3 lines the ghost label up with the text above. */}
              {!last && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="-ml-3 text-muted-foreground"
                  onClick={() => save("done")}
                >
                  {m.tour_skip()}
                </Button>
              )}
              <Button
                ref={primaryRef}
                size="sm"
                className="ml-auto"
                onClick={() =>
                  step.tryLabel
                    ? (target.element as HTMLElement).click()
                    : advance()
                }
              >
                {step.tryLabel?.() ?? (last ? m.tour_done() : m.tour_next())}
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

type Target = { element: Element; rect: DOMRect }

const sameRect = (a: DOMRect, b: DOMRect) =>
  a.top === b.top &&
  a.left === b.left &&
  a.width === b.width &&
  a.height === b.height

/**
 * The element `selector` names, and where it is. It can load late, move, or
 * hide, so it's read again when the page changes, at most once a frame. A
 * dialog on top pauses the tour.
 */
function useTourTarget(selector: string | null) {
  const [target, setTarget] = useState<Target | null>(null)

  useEffect(() => {
    if (!selector) return setTarget(null)
    let frame = 0
    let watched: Element | null = null
    const read = () => {
      frame = 0
      const element = document.querySelector(selector)
      if (element !== watched) {
        if (watched) resizes.unobserve(watched)
        if (element) resizes.observe(element)
        watched = element
      }
      const rect = element?.getBoundingClientRect()
      const covered = document.querySelector('[data-slot="dialog-content"]')
      setTarget((prev) => {
        if (!element || !rect?.width || covered) return null
        if (prev?.element === element && sameRect(prev.rect, rect)) return prev
        return { element, rect }
      })
    }
    const schedule = () => {
      frame ||= requestAnimationFrame(read)
    }

    const resizes = new ResizeObserver(schedule)
    resizes.observe(document.body)
    const mutations = new MutationObserver(schedule)
    mutations.observe(document.body, { childList: true, subtree: true })
    // Captured: scrolls don't bubble. Transitions move things without a resize.
    const events = ["scroll", "resize", "transitionend", "animationend"]
    for (const type of events) window.addEventListener(type, schedule, true)
    read()

    return () => {
      cancelAnimationFrame(frame)
      resizes.disconnect()
      mutations.disconnect()
      for (const type of events)
        window.removeEventListener(type, schedule, true)
    }
  }, [selector])

  return target
}

const PADDING = 4

/** Dims the page and blocks clicks on it, except through a hole at `rect`. */
function Spotlight({ rect }: { rect: DOMRect }) {
  const top = rect.top - PADDING
  const left = rect.left - PADDING
  const bottom = rect.bottom + PADDING
  const right = rect.right + PADDING

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-50">
      <div
        className="absolute rounded-lg transition-[top,left,width,height] duration-200 ease-out motion-reduce:transition-none"
        style={{
          top,
          left,
          width: right - left,
          height: bottom - top,
          boxShadow: "0 0 0 2px var(--iris), 0 0 0 100vmax rgb(0 0 0 / 0.55)",
        }}
      />
      {/* Click shields on the four sides of the hole. */}
      <div
        className="pointer-events-auto absolute inset-x-0 top-0"
        style={{ height: top }}
      />
      <div
        className="pointer-events-auto absolute inset-x-0 bottom-0"
        style={{ top: bottom }}
      />
      <div
        className="pointer-events-auto absolute left-0"
        style={{ top, height: bottom - top, width: left }}
      />
      <div
        className="pointer-events-auto absolute right-0"
        style={{ top, height: bottom - top, left: right }}
      />
    </div>
  )
}
