import {
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { flushSync } from "react-dom"
import { cn } from "@/lib/utils"

export const GRID_CLASS =
  "grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4"

/**
 * A grid of up to this many cards mounts all of them. A longer one starts with
 * this many, more than the first screen shows, until it has been measured.
 */
const PLAIN_LIMIT = 60

/** Measured from the page. `from` and `to` are the first and last row to mount. */
type Layout = {
  columns: number
  gap: number
  /** From the top of one row to the top of the next. */
  rowStep: number
  from: number
  to: number
}

/**
 * The card grid of the galleries. A long one mounts only the rows within a
 * screen of the viewport, and empty boxes hold the place of the others.
 *
 * Three more places are always mounted, for the keyboard and open menus:
 * the first and the last row, where Tab enters the grid, and the rows around
 * the card used last, which keeps its focus, menu and dialog when it scrolls
 * away.
 */
export function CardGrid({
  ids,
  renderCard,
}: {
  /** The id of every card, in grid order. */
  ids: string[]
  /**
   * A card with its id as `key` and `data-motion-id`. All are equally high. It
   * also needs an `id`: without one, Chrome finds the place to scroll to after
   * a reload by counting cards, and most are missing.
   */
  renderCard: (index: number) => ReactNode
}) {
  const grid = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<Layout | null>(null)
  const [lastUsed, setLastUsed] = useState({ id: "", index: -1 })
  // A grid that was long stays so: a switch while cards move would lose track.
  const isLong = ids.length > PLAIN_LIMIT || layout !== null

  const [measure] = useState(() => () => {
    const next = grid.current && measureGrid(grid.current)
    if (next)
      setLayout((current) =>
        current && isSameLayout(current, next) ? current : next,
      )
  })
  // After every render: a change of the list or above the grid can move rows.
  useLayoutEffect(() => {
    if (isLong) measure()
  })
  useEffect(() => {
    if (!isLong || !grid.current) return
    const observer = new ResizeObserver(measure)
    observer.observe(grid.current)
    window.addEventListener("resize", measure)
    // In the same frame, or dragging the scrollbar would show empty rows.
    const onScroll = () => flushSync(measure)
    // Capture: whichever element scrolls.
    const options = { capture: true, passive: true }
    document.addEventListener("scroll", onScroll, options)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
      document.removeEventListener("scroll", onScroll, options)
    }
  }, [isLong, measure])

  const rememberCard = ({ target }: SyntheticEvent) => {
    const card = (target as Element).closest<HTMLElement>("[data-motion-id]")
    const id = card?.dataset.motionId
    if (id && id !== lastUsed.id) setLastUsed({ id, index: ids.indexOf(id) })
  }

  // Always one flat list, so React keeps the cards when the layout is known.
  let cards: ReactNode[]
  if (!isLong) cards = ids.map((_, index) => renderCard(index))
  else if (!layout)
    cards = [
      ...ids.slice(0, PLAIN_LIMIT).map((_, index) => renderCard(index)),
      // The other cards' places, so the page has its height at once.
      <div
        key="unmeasured"
        aria-hidden
        className="contents [&>i]:box-content [&>i]:aspect-[4/3] [&>i]:rounded-card [&>i]:bg-accent [&>i]:pb-14.5"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: a constant
        dangerouslySetInnerHTML={{
          __html: "<i></i>".repeat(ids.length - PLAIN_LIMIT),
        }}
      />,
    ]
  else {
    const index = ids.indexOf(lastUsed.id)
    cards = mountedRows(
      layout,
      Math.ceil(ids.length / layout.columns),
      // A card that was just removed keeps the rows around it for the motion.
      index === -1 ? lastUsed.index : index,
    ).flatMap((row, i, rows) => {
      const start = row * layout.columns
      const skipped = row - (rows[i - 1] ?? -1) - 1
      const rowCards = ids
        .slice(start, start + layout.columns)
        .map((_, column) => renderCard(start + column))
      return skipped === 0
        ? rowCards
        : [
            <div
              // Tied to the card behind it, so React never moves a card.
              key={`before-${ids[start]}`}
              aria-hidden
              className="col-span-full"
              style={emptyRowsStyle(layout, skipped)}
            />,
            ...rowCards,
          ]
    })
  }

  return (
    <div
      ref={grid}
      // Mount fade so the swap from skeletons isn't a single-frame pop.
      // Reduced-motion keeps it: opacity-only is already the gentle form.
      className={cn(
        GRID_CLASS,
        "animate-in fade-in-0 duration-200",
        // The empty boxes need each mounted card at its real height.
        isLong && "*:contain-content *:[content-visibility:visible]",
      )}
      onFocusCapture={rememberCard}
      onPointerDownCapture={rememberCard}
    >
      {cards}
    </div>
  )
}

/**
 * An empty box in the place of `count` rows. It draws the shapes of their cards:
 * a fast flick can get to it before the cards do.
 */
function emptyRowsStyle({ columns, gap, rowStep }: Layout, count: number) {
  return {
    height: count * rowStep - gap,
    backgroundImage: `linear-gradient(var(--accent) ${rowStep - gap}px, transparent 0)`,
    backgroundSize: `calc((100% - ${(columns - 1) * gap}px) / ${columns}) ${rowStep}px`,
    backgroundRepeat: "space repeat",
  }
}

/** Null while the grid is hidden. */
function measureGrid(grid: HTMLElement): Layout | null {
  const card = grid.firstElementChild
  // Not its box, which shrinks during a press.
  const height = card ? Number.parseFloat(getComputedStyle(card).height) : 0
  if (!(height > 0)) return null
  const { gridTemplateColumns, rowGap } = getComputedStyle(grid)
  const gap = Number.parseFloat(rowGap)
  const rowStep = height + gap
  const { top } = grid.getBoundingClientRect()
  return {
    columns: gridTemplateColumns.split(" ").length,
    gap,
    rowStep,
    from: Math.floor((-top - innerHeight) / rowStep),
    to: Math.floor((-top + 2 * innerHeight) / rowStep),
  }
}

const isSameLayout = (a: Layout, b: Layout) =>
  a.columns === b.columns &&
  a.gap === b.gap &&
  a.rowStep === b.rowStep &&
  a.from === b.from &&
  a.to === b.to

function mountedRows(
  { columns, from, to }: Layout,
  count: number,
  lastUsed: number,
) {
  const rows = new Set([0, count - 1])
  const add = (first: number, last: number) => {
    for (let row = Math.max(first, 0); row <= Math.min(last, count - 1); row++)
      rows.add(row)
  }
  add(from, to)
  if (lastUsed !== -1) {
    const row = Math.floor(lastUsed / columns)
    add(row - 1, row + 1)
  }
  return [...rows].sort((a, b) => a - b)
}
