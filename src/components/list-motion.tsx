import { Component, createRef } from "react"

// The curve is --ease-enter.
const EASING = "cubic-bezier(0.23, 1, 0.32, 1)"
const MOVE = { duration: 200, easing: EASING }
const LEAVE = { duration: 150, easing: EASING, fill: "forwards" } as const

const marked = new Set<string>()

/**
 * Marks items the person is adding to or removing from a list. Call it in the
 * same task as the cache write. The lists animate marked changes only, so
 * loads, searches, sorts and teammates' changes stay still.
 */
export function markListChange(ids: string[]) {
  for (const id of ids) marked.add(id)
  // Longer than React needs to show the write.
  setTimeout(() => {
    for (const id of ids) marked.delete(id)
  }, 100)
}

/** An item as it looks right now, mid-motion too. x and y are its center. */
function lookAt(item: HTMLElement) {
  const { x, y, width, height } = item.getBoundingClientRect()
  return {
    item,
    x: x + width / 2,
    y: y + height / 2,
    // Without the scale of a press or an entrance.
    width: item.offsetWidth,
    height: item.offsetHeight,
    opacity: Number(getComputedStyle(item).opacity),
  }
}
type Look = ReturnType<typeof lookAt>

function isInView(item: HTMLElement) {
  const { top, bottom } = item.getBoundingClientRect()
  return bottom > 0 && top < innerHeight
}

type Before = {
  /** The first slot on screen. */
  start: number
  onScreen: Map<string, Look>
  /** The opacity of the copies still fading out. */
  leaving: Map<string, number>
  /** The slot with the keyboard focus, or -1. */
  focused: number
}

/**
 * The items on screen, and those just pushed off it. Goes from a slot that was
 * on screen both ways to the edges, so it never measures the rest.
 */
function lookAround(items: HTMLElement[], { start, onScreen }: Before) {
  const looks: Look[] = []
  const add = (item: HTMLElement | undefined) => {
    if (!item) return false
    const look = lookAt(item)
    const isNear =
      onScreen.has(idOf(item)) ||
      (look.y + look.height / 2 > 0 && look.y - look.height / 2 < innerHeight)
    if (isNear) looks.push(look)
    return isNear
  }
  for (let i = start; add(items[i]); i++);
  for (let i = start - 1; add(items[i]); i--);
  return looks
}

/**
 * A copy, not the item itself: a menu or dialog the item opened has to see that
 * it is gone, or it would not pass on the focus.
 */
function copyOf({ item, width, height }: Look) {
  const copy = item.cloneNode(true) as HTMLElement
  copy.removeAttribute("id")
  copy.removeAttribute("data-motion-id")
  copy.setAttribute("inert", "")
  copy.setAttribute("aria-hidden", "true")
  Object.assign(copy.style, {
    position: "absolute",
    width: `${width}px`,
    height: `${height}px`,
    // Drawn from the first frame.
    contentVisibility: "visible",
  })
  // The drawn images themselves: copied ones may have to load again.
  const images = item.querySelectorAll("img")
  for (const [i, image] of copy.querySelectorAll("img").entries())
    image.replaceWith(images[i])
  return copy
}

const idOf = (item: HTMLElement) => item.dataset.motionId ?? ""

type Props = {
  /** The list's item ids, in order. */
  ids: string[]
  children: React.ReactNode
}

/**
 * Animates the change when the person adds or removes items (see
 * `markListChange`): items slide to their new place, new ones fade in, and
 * inert copies of the removed ones fade out behind them. The list itself is
 * always in its final state, so nothing waits for the motion.
 *
 * Every element that moves has a `data-motion-id`. It may be anywhere in this
 * component's parent element, in order from top to bottom.
 */
export class ListMotion extends Component<Props> {
  private layer = createRef<HTMLDivElement>()
  private observer: IntersectionObserver | undefined
  /** Missing: the observer hasn't seen it, like a card that scrolling mounted. */
  private onScreen = new WeakMap<Element, boolean>()
  private moves = new Set<Animation>()
  private copies = new Map<string, HTMLElement>()

  private items() {
    const parent = this.layer.current?.parentElement
    return [
      ...(parent?.querySelectorAll<HTMLElement>("[data-motion-id]") ?? []),
    ]
  }

  componentDidMount() {
    this.observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries)
        this.onScreen.set(target, isIntersecting)
    })
    for (const item of this.items()) this.observer.observe(item)
  }

  componentWillUnmount() {
    this.observer?.disconnect()
  }

  getSnapshotBeforeUpdate({ ids: previous }: Props): Before | null {
    const { ids } = this.props
    if (![...marked].some((id) => previous.includes(id) !== ids.includes(id)))
      return null
    const items = this.items()
    const onScreen = items.filter(
      (item) => this.onScreen.get(item) ?? isInView(item),
    )
    return {
      start: Math.max(0, items.indexOf(onScreen[0])),
      onScreen: new Map(onScreen.map((item) => [idOf(item), lookAt(item)])),
      leaving: new Map(
        [...this.copies].map(([id, copy]) => [id, lookAt(copy).opacity]),
      ),
      focused: items.findIndex((item) => item.contains(document.activeElement)),
    }
  }

  componentDidUpdate(
    { ids: previous }: Props,
    _: unknown,
    before: Before | null,
  ) {
    const { ids } = this.props
    if (
      ids.length === previous.length &&
      ids.every((id, i) => id === previous[i])
    )
      return
    const layer = this.layer.current
    if (!layer) return
    const items = this.items()
    for (const item of items) this.observer?.observe(item)
    // The old motion ends here. What moves on starts from where it was.
    for (const move of this.moves) move.cancel()
    this.moves.clear()
    const present = new Set(items.map(idOf))
    for (const [id, copy] of this.copies)
      if (!before || present.has(id)) {
        copy.remove()
        this.copies.delete(id)
      }
    if (!before) return
    // Everything goes in before the page is measured, so it is styled and laid
    // out once.
    const copies = [...before.onScreen.values()]
      .filter(({ item }) => !present.has(idOf(item)))
      .map((look) => ({ look, copy: copyOf(look) }))
    layer.append(...copies.map(({ copy }) => copy))
    // Cards the browser skipped until now (content-visibility) have a guessed
    // height. The ones coming on screen need their real one to be measured.
    const arriving = items
      .slice(before.start, before.start + before.onScreen.size + 1)
      .filter((item) => !before.onScreen.has(idOf(item)))
    for (const item of arriving) item.style.contentVisibility = "visible"
    const now = lookAround(items, before)
    const origin = layer.getBoundingClientRect()
    for (const item of arriving) item.style.contentVisibility = ""

    const still = matchMedia("(prefers-reduced-motion: reduce)").matches
    for (const { look, copy } of copies) {
      copy.style.left = `${look.x - look.width / 2 - origin.x}px`
      copy.style.top = `${look.y - look.height / 2 - origin.y}px`
      this.leave(idOf(look.item), copy, look.opacity, still)
    }
    for (const { item, x, y } of now) {
      const from = before.onScreen.get(idOf(item))
      if (from && !still) this.move(item, from.x - x, from.y - y, from.opacity)
      if (!from) this.enter(item, before.leaving.get(idOf(item)) ?? 0, still)
    }

    // The focus went with a removed item: pass it to the one in its place.
    if (before.focused !== -1 && document.activeElement === document.body)
      items[Math.min(before.focused, items.length - 1)]
        ?.querySelector<HTMLElement>("a, button")
        ?.focus({ preventScroll: true })
  }

  private play(animation: Animation) {
    this.moves.add(animation)
    animation.onfinish = () => this.moves.delete(animation)
  }

  private enter(item: HTMLElement, opacity: number, still: boolean) {
    this.play(
      item.animate(
        { opacity: [opacity, 1], ...(!still && { scale: [0.97, 1] }) },
        MOVE,
      ),
    )
    if (still) return
    // The star of a newly starred row.
    const star = item.querySelector("[data-motion-star]")
    if (star) this.play(star.animate({ scale: [0.5, 1] }, MOVE))
  }

  /** From an offset and an opacity: it may have been in the middle of a move. */
  private move(item: HTMLElement, dx: number, dy: number, opacity: number) {
    if (dx === 0 && dy === 0 && opacity === 1) return
    const old = `${dx}px ${dy}px`
    // To another row of a grid, a slide would cross the cards between. The card
    // fades out in its old place and in at the new one.
    const wraps = Math.abs(dx) > 1 && Math.abs(dy) > 1
    this.play(
      item.animate(
        wraps
          ? {
              translate: [old, old, "0px 0px", "0px 0px"],
              opacity: [opacity, 0, 0, 1],
              offset: [0, 0.35, 0.35, 1],
            }
          : { translate: [old, "0px 0px"], opacity: [opacity, 1] },
        wraps ? { duration: MOVE.duration } : MOVE,
      ),
    )
  }

  private leave(
    id: string,
    copy: HTMLElement,
    opacity: number,
    still: boolean,
  ) {
    this.copies.set(id, copy)
    copy.animate(
      { opacity: [opacity, 0], ...(!still && { scale: [1, 0.97] }) },
      LEAVE,
    ).onfinish = () => {
      copy.remove()
      if (this.copies.get(id) === copy) this.copies.delete(id)
    }
  }

  render() {
    return (
      <>
        <div
          ref={this.layer}
          className="pointer-events-none relative size-0 list-none contain-layout **:animate-none!"
        />
        {this.props.children}
      </>
    )
  }
}
