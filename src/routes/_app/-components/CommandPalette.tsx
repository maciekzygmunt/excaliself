import { ParaglideMessage } from "@inlang/paraglide-js-react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import fuzzysort from "fuzzysort"
import {
  ArrowLeft,
  File,
  Folder,
  FolderX,
  House,
  LayoutGrid,
  LogOut,
  type LucideIcon,
  Search,
  Settings,
  Trash2,
} from "lucide-react"
import {
  createContext,
  Fragment,
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { sortDrawings } from "@/components/drawing-gallery/browse"
import { HintKey } from "@/components/key-hint"
import { SpaceLabel } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import type { Space } from "@/db/schema"
import { currentUserQueryOptions } from "@/features/account/queries"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { findInScene } from "@/features/drawings/search"
import { foldersQueryOptions } from "@/features/folders/queries"
import { setDeviceAccount } from "@/features/offline/store"
import { useCommandPaletteShortcut } from "@/hooks/use-command-palette-shortcut"
import { authClient } from "@/lib/auth-client"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { useCreateDialog } from "./CreateDialog"

// A row inside a route-contributed context section. An onSelect row closes
// the palette first, then runs — the palette is list-only, so text entry and
// confirmations happen in the standard dialogs it closes into. A pickFolder
// row is the one nested flow (spec §4.1): it swaps the palette to a filterable
// list of folderSpace's folders instead, and pickFolder fires with the chosen
// destination (null for the root) once the palette has closed.
export type PaletteContextRow = {
  id: string
  label: string
  icon: LucideIcon
  destructive?: boolean
  /** The row opens another page, so focus doesn't go back to the opener. */
  leavesPage?: boolean
} & (
  | { onSelect: () => void; pickFolder?: undefined }
  | {
      onSelect?: undefined
      pickFolder: (folderId: string | null) => void
      folderSpace: Space
    }
)

// The palette's Context section (spec §4.1): rendered above Drawings and Go
// to, it exists only on the surfaces §5 lists — routes contribute it via
// usePaletteContextSection; everywhere else the palette shows globals only.
export type PaletteContextSection = {
  title: string
  rows: PaletteContextRow[]
}

// Sections render in the fixed order Context → Drawings → Go to → Actions
// (spec §4.1), never score-interleaved. Go to holds exactly these four static
// rows, joined by folder matches as dynamic rows while typing (never static);
// Actions exactly these three — no theme row, no invite actions.
type PaletteRow =
  | {
      kind: "goto"
      id: string
      label: string
      // Muted trailing text: why a drawing matched when it wasn't its title
      detail?: string
      // A drawing's space, labelled while Team is on
      space?: Space
      icon: LucideIcon
      to: string
      params?: { id: string }
    }
  | {
      kind: "action"
      id: "new-drawing" | "new-folder" | "sign-out"
      label: string
      icon: LucideIcon
    }
  | ({ kind: "context" } & PaletteContextRow)
  | {
      kind: "pick-folder"
      id: string
      label: string
      icon: LucideIcon
      folderId: string | null
    }

// Functions, so the labels are read in the current locale at render.
const goToRows = (): PaletteRow[] => [
  {
    kind: "goto",
    id: "home",
    label: m.palette_home(),
    icon: House,
    to: "/draw",
  },
  {
    kind: "goto",
    id: "drawings",
    label: m.palette_all_drawings(),
    icon: LayoutGrid,
    to: "/drawings",
  },
  {
    kind: "goto",
    id: "trash",
    label: m.palette_trash(),
    icon: Trash2,
    to: "/trash",
  },
  {
    kind: "goto",
    id: "settings",
    label: m.palette_settings(),
    icon: Settings,
    to: "/settings",
  },
]

const actionRows = (): PaletteRow[] => [
  {
    kind: "action",
    id: "new-drawing",
    label: m.palette_new_drawing(),
    icon: File,
  },
  {
    kind: "action",
    id: "new-folder",
    label: m.palette_new_folder(),
    icon: Folder,
  },
  { kind: "action", id: "sign-out", label: m.palette_sign_out(), icon: LogOut },
]

const matchesQuery = (q: string, label: string) =>
  q === "" || fuzzysort.single(q, label) !== null

/** Best match first; equal scores keep the order of `items`. */
const rankedByFuzzy = <T,>(
  q: string,
  items: T[],
  name: (item: T) => string,
): T[] => {
  if (q === "") return items
  const indexed = items.map((item, index) => ({ item, index }))
  // fuzzysort returns ties in no particular order
  return [...fuzzysort.go(q, indexed, { key: ({ item }) => name(item) })]
    .sort((a, b) => b.score - a.score || a.obj.index - b.obj.index)
    .map((result) => result.obj.item)
}

// Rendering thousands of rows blocks typing for over a second
const MAX_DRAWING_ROWS = 50

type CommandPaletteProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  contextSection?: PaletteContextSection | null
}

/**
 * The palette's shell, mounted on every page. The dialog drops its content
 * while closed, so the palette's queries and search run only while it shows.
 */
export function CommandPalette(props: CommandPaletteProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  // A row that opens a page keeps focus off the button that opened the palette:
  // there, Space would open it again instead of panning the canvas.
  const [leaving, setLeaving] = useState(false)
  if (props.open && leaving) setLeaving(false)
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        showCloseButton={false}
        focusRef={inputRef}
        finalFocus={!leaving}
        // Opened by keyboard many times a day, so it never animates. The bang
        // beats data-open:animate-in, which a bare animate-none loses to.
        className="top-[30%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-md animate-none!"
        overlayClassName="transition-none data-starting-style:opacity-100 data-ending-style:opacity-100"
      >
        <PaletteBody
          {...props}
          inputRef={inputRef}
          onLeave={() => setLeaving(true)}
        />
      </DialogContent>
    </Dialog>
  )
}

function PaletteBody({
  onOpenChange,
  contextSection,
  inputRef,
  onLeave,
}: CommandPaletteProps & {
  inputRef: RefObject<HTMLInputElement | null>
  onLeave: () => void
}) {
  const navigate = useNavigate()
  const { openCreateDrawingDialog, openCreateFolderDialog } = useCreateDialog()
  const [query, setQuery] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)
  // Non-null while the nested folder picker is showing (spec §4.1) — holds
  // the onPick and the space of the context row that opened it
  const [folderPicker, setFolderPicker] = useState<{
    onPick: (folderId: string | null) => void
    space: Space
  } | null>(null)

  // Swapping lists (typing, entering or leaving the picker) restarts the
  // selection at the top of a freshly scrolled list
  const resetList = () => {
    setActiveIndex(0)
    const list = document.getElementById("command-palette-list")
    if (list) list.scrollTop = 0
  }

  const { data: drawings } = useQuery(drawingsQueryOptions())
  const { data: folders } = useQuery(foldersQueryOptions())
  const { data: spacesEnabled = false } = useQuery({
    ...currentUserQueryOptions(),
    select: (user) => user.sharedSpaces.length > 0,
  })

  // Fuzzy matching: "rdmap" finds "Roadmap". Static sections (Context, Go to,
  // Actions) only filter — their fixed order is muscle memory, so a score
  // must never reshuffle them. Dynamic lists (drawings, folders, the picker)
  // rank best match first via rankedByFuzzy.
  // Every list is memoized: moving the selection must not search again.
  const q = query.trim()

  const contextRows = useMemo<PaletteRow[]>(
    () =>
      (contextSection?.rows ?? [])
        .filter((row) => matchesQuery(q, row.label))
        .map((row) => ({ kind: "context", ...row })),
    [contextSection, q],
  )

  // getDrawings already excludes trashed rows; filter again so a stale cache
  // write can never surface one (trash is found via Trash). Sorted here rather
  // than trusting cache order, since only updatedAt defines "most recent".
  const recentDrawings = useMemo(
    () =>
      sortDrawings(
        (drawings ?? []).filter((d) => d.deletedAt === null),
        "last-edited",
      ),
    [drawings],
  )

  // Empty input is the launcher: the 5 most recent drawings lead the list, so
  // ⌘K → Enter reopens the last-edited drawing from anywhere (spec §3.2).
  // Typing swaps the section to a fuzzy search over titles, best match first,
  // then drawings whose scene text contains the query. Scene text is
  // substring-only: fuzzy over a whole scene matches nearly anything. The cut
  // comes after ranking, so the best matches always show.
  const { drawingRows, drawingMatches } = useMemo(() => {
    const titleMatches =
      q === ""
        ? recentDrawings.slice(0, 5)
        : rankedByFuzzy(q, recentDrawings, (d) => d.name)
    const titleMatchIds = new Set(titleMatches.map((d) => d.id))
    const sceneMatches = recentDrawings.flatMap((d) => {
      if (titleMatchIds.has(d.id)) return []
      const snippet = findInScene(d, q)
      return snippet === null ? [] : [{ drawing: d, snippet }]
    })
    const matches = [
      ...titleMatches.map((drawing) => ({ drawing, snippet: undefined })),
      ...sceneMatches,
    ]
    const drawingRows = matches.slice(0, MAX_DRAWING_ROWS).map(
      ({ drawing: d, snippet }): PaletteRow => ({
        kind: "goto",
        id: `drawing-${d.id}`,
        label: d.name,
        detail: snippet,
        space: spacesEnabled ? d.space : undefined,
        icon: File,
        to: "/draw/$id",
        params: { id: d.id },
      }),
    )
    return { drawingRows, drawingMatches: matches.length }
  }, [recentDrawings, q, spacesEnabled])
  const drawingsCut = !folderPicker && drawingMatches > drawingRows.length

  // Folders are never static Go to rows — they only appear while typing
  const folderRows = useMemo<PaletteRow[]>(
    () =>
      q === ""
        ? []
        : rankedByFuzzy(q, folders ?? [], (f) => f.name).map((f) => ({
            kind: "goto",
            id: `folder-${f.id}`,
            label: f.name,
            icon: Folder,
            to: "/folder/$id",
            params: { id: f.id },
          })),
    [folders, q],
  )

  // The nested picker replaces every section with one filterable folder list,
  // root first as "No folder" (spec §4.1) — ranked like any other row so
  // typing a folder name doesn't pin a barely-matched root above the matches
  const picking = folderPicker !== null
  const pickerSpace = folderPicker?.space
  const folderPickerRows = useMemo<PaletteRow[]>(
    () =>
      picking
        ? rankedByFuzzy(
            q,
            [
              {
                kind: "pick-folder" as const,
                id: "move-root",
                label: m.palette_no_folder(),
                icon: FolderX,
                folderId: null,
              },
              ...(folders ?? [])
                .filter((f) => f.space === pickerSpace)
                .map((f) => ({
                  kind: "pick-folder" as const,
                  id: `move-folder-${f.id}`,
                  label: f.name,
                  icon: Folder,
                  folderId: f.id,
                })),
            ],
            (row) => row.label,
          )
        : [],
    [picking, pickerSpace, folders, q],
  )

  // Empty sections collapse; activeIndex runs across the remaining sections
  // so arrow keys walk the whole list, not one section
  const contextTitle = contextSection?.title
  const { sections, rows } = useMemo(() => {
    const matches = (row: PaletteRow) => matchesQuery(q, row.label)
    const sections = (
      picking
        ? [
            {
              title: m.palette_section_move(),
              rows: folderPickerRows,
              offset: 0,
            },
          ]
        : [
            ...(contextTitle !== undefined
              ? [{ title: contextTitle, rows: contextRows, offset: 0 }]
              : []),
            {
              title: m.palette_section_drawings(),
              rows: drawingRows,
              offset: 0,
            },
            {
              title: m.palette_section_goto(),
              rows: [...goToRows().filter(matches), ...folderRows],
              offset: 0,
            },
            {
              title: m.palette_section_actions(),
              rows: actionRows().filter(matches),
              offset: 0,
            },
          ]
    ).filter((section) => section.rows.length > 0)
    for (let i = 1; i < sections.length; i++) {
      sections[i].offset = sections[i - 1].offset + sections[i - 1].rows.length
    }
    return { sections, rows: sections.flatMap((section) => section.rows) }
  }, [
    picking,
    folderPickerRows,
    contextTitle,
    contextRows,
    drawingRows,
    folderRows,
    q,
  ])

  const closeFolderPicker = () => {
    setFolderPicker(null)
    setQuery("")
    resetList()
    inputRef.current?.focus()
  }

  const select = async (row: PaletteRow) => {
    if (row.kind === "context" && row.pickFolder) {
      // The one row that doesn't close the palette: swap to the picker with a
      // fresh query — the text that matched "Move to folder…" would otherwise
      // filter the folder list it just opened
      setFolderPicker({ onPick: row.pickFolder, space: row.folderSpace })
      setQuery("")
      resetList()
      // The clicked row unmounts and would drop focus out of the input, where
      // the next key is a page shortcut
      inputRef.current?.focus()
      return
    }
    onOpenChange(false)
    if (row.kind === "pick-folder") {
      folderPicker?.onPick(row.folderId)
    } else if (row.kind === "context") {
      if (row.leavesPage) onLeave()
      row.onSelect()
    } else if (row.kind === "goto") {
      onLeave()
      navigate({ to: row.to, params: row.params })
    } else if (row.id === "new-drawing") {
      // The palette is list-only, never a form — both create rows close it
      // into the standard create dialog (spec §4.1)
      openCreateDrawingDialog()
    } else if (row.id === "new-folder") {
      openCreateFolderDialog()
    } else {
      await authClient.signOut()
      setDeviceAccount(null)
      window.location.href = "/login"
    }
  }

  // Rows are memoized, so they get one click handler that reads the latest
  // `select`.
  const latestSelect = useRef(select)
  useEffect(() => {
    latestSelect.current = select
  })
  const onRowSelect = useCallback(
    (row: PaletteRow) => void latestSelect.current(row),
    [],
  )

  // Keyboard moves must keep the active row visible in the scrollable list.
  // Only keyboard: scrolling on hover would yank the list under the cursor.
  // The rows are all rendered, so the target exists before React re-renders.
  const moveActive = (delta: number) => {
    if (!rows.length) return
    const next = (activeIndex + delta + rows.length) % rows.length
    setActiveIndex(next)
    document
      .getElementById(`command-palette-row-${rows[next].id}`)
      ?.scrollIntoView?.({ block: "nearest" })
  }

  const onInputKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      moveActive(1)
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      moveActive(-1)
    } else if (e.key === "Enter") {
      e.preventDefault()
      const row = rows[activeIndex]
      if (row) select(row)
    } else if (e.key === "Backspace" && folderPicker && query === "") {
      // Backspace with nothing left to delete steps out of the nested picker
      // back to the main list (spec §4.1); Esc still closes the palette
      e.preventDefault()
      closeFolderPicker()
    }
  }

  return (
    <>
      <DialogTitle className="sr-only">{m.palette_title()}</DialogTitle>
      {/* The sunken input well — the palette's place-to-type. */}
      <div className="flex items-center gap-2.5 rounded-md bg-well px-3 py-2.5 shadow-well m-2 mb-0">
        <Search
          className="h-4 w-4 shrink-0 text-muted-foreground/50"
          strokeWidth={2.5}
        />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            resetList()
          }}
          onKeyDown={onInputKeyDown}
          role="combobox"
          aria-expanded="true"
          aria-controls="command-palette-list"
          aria-describedby={drawingsCut ? "command-palette-cut" : undefined}
          aria-activedescendant={
            rows[activeIndex]
              ? `command-palette-row-${rows[activeIndex].id}`
              : undefined
          }
          placeholder={
            folderPicker ? m.palette_search_folders() : m.palette_search()
          }
          className="flex-1 bg-transparent text-sm text-foreground outline-none pointer-coarse:-my-2 pointer-coarse:h-10 placeholder:text-faint-foreground"
        />
      </div>
      <div
        id="command-palette-list"
        role="listbox"
        aria-label={m.palette_results()}
        className="scrollbar-subtle max-h-80 overflow-y-auto p-1.5 pointer-coarse:max-h-[min(20rem,calc(70dvh-7rem))]"
      >
        {rows.length > 0 ? (
          sections.map((section) => (
            <Fragment key={section.title}>
              <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-faint-foreground">
                {section.title}
              </div>
              {section.rows.map((row, i) => (
                <PaletteRowButton
                  key={row.id}
                  row={row}
                  index={section.offset + i}
                  isActive={section.offset + i === activeIndex}
                  onHover={setActiveIndex}
                  onSelect={onRowSelect}
                />
              ))}
              {drawingsCut && section.rows === drawingRows && (
                <p
                  id="command-palette-cut"
                  className="px-2.5 py-1.5 text-xs text-faint-foreground"
                >
                  {m.palette_drawings_cut({
                    shown: drawingRows.length,
                    total: drawingMatches,
                  })}
                </p>
              )}
            </Fragment>
          ))
        ) : (
          <p className="px-2.5 py-6 text-center text-[13px] text-faint-foreground">
            {m.palette_no_results()}
          </p>
        )}
      </div>
      {folderPicker && (
        // The keys below don't show on touch screens.
        <div className="hidden border-t border-hairline bg-muted/40 p-1.5 pointer-coarse:block">
          <Button variant="ghost" size="sm" onClick={closeFolderPicker}>
            <ArrowLeft />
            {m.drawing_back()}
          </Button>
        </div>
      )}
      <div className="flex items-center gap-3 border-t border-hairline bg-muted/40 px-4 py-2 text-xs text-faint-foreground pointer-coarse:hidden">
        <span className="flex items-center gap-1">
          <ParaglideMessage
            message={m.palette_hint_navigate}
            markup={{ key: HintKey }}
          />
        </span>
        <span className="flex items-center gap-1">
          <ParaglideMessage
            message={m.palette_hint_open}
            markup={{ key: HintKey }}
          />
        </span>
        {folderPicker && (
          <span className="flex items-center gap-1">
            <ParaglideMessage
              message={m.palette_hint_back}
              markup={{ key: HintKey }}
            />
          </span>
        )}
        <span className="flex items-center gap-1">
          <ParaglideMessage
            message={m.palette_hint_close}
            markup={{ key: HintKey }}
          />
        </span>
      </div>
    </>
  )
}

/** One row. Memoized, so moving the selection re-renders two rows, not all. */
const PaletteRowButton = memo(function PaletteRowButton({
  row,
  index,
  isActive,
  onHover,
  onSelect,
}: {
  row: PaletteRow
  index: number
  isActive: boolean
  onHover: (index: number) => void
  onSelect: (row: PaletteRow) => void
}) {
  const destructive = row.kind === "context" && row.destructive
  return (
    <button
      id={`command-palette-row-${row.id}`}
      type="button"
      role="option"
      aria-selected={isActive}
      onMouseEnter={() => onHover(index)}
      onClick={() => onSelect(row)}
      className={cn(
        // scroll-my keeps keyboard scrollIntoView from
        // flushing the row against the scrollport edge
        "flex w-full scroll-my-1.5 items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] pointer-coarse:min-h-9.5",
        destructive ? "text-destructive" : "text-foreground",
        isActive && "bg-iris-muted",
      )}
    >
      <row.icon
        className={cn(
          "h-3.5 w-3.5 shrink-0 transition-colors",
          destructive
            ? "text-destructive"
            : isActive
              ? "text-iris"
              : "text-muted-foreground/40",
        )}
      />
      <span className="truncate">{row.label}</span>
      {row.kind === "goto" && row.detail && (
        <span className="min-w-0 flex-1 truncate text-faint-foreground">
          {row.detail}
        </span>
      )}
      {row.kind === "goto" && row.space && (
        <SpaceLabel
          space={row.space}
          className="ml-auto pl-2 text-[11px] text-faint-foreground"
        />
      )}
    </button>
  )
})

type CommandPaletteContextValue = {
  openCommandPalette: () => void
  registerContextSection: (section: PaletteContextSection) => () => void
}

const CommandPaletteContext = createContext<CommandPaletteContextValue | null>(
  null,
)

export function CommandPaletteProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [contextSection, setContextSection] =
    useState<PaletteContextSection | null>(null)
  const openCommandPalette = useCallback(() => setOpen(true), [])
  useCommandPaletteShortcut(openCommandPalette)

  const registerContextSection = useCallback(
    (section: PaletteContextSection) => {
      setContextSection(section)
      return () => {
        // Only clear our own registration — on a route change the incoming
        // route may have registered before this cleanup runs
        setContextSection((current) => (current === section ? null : current))
      }
    },
    [],
  )

  // Memoized so a section registration doesn't re-render every consumer —
  // a consumer that rebuilds its section on render would loop otherwise
  const value = useMemo(
    () => ({ openCommandPalette, registerContextSection }),
    [openCommandPalette, registerContextSection],
  )

  return (
    <CommandPaletteContext.Provider value={value}>
      {children}
      <CommandPalette
        open={open}
        onOpenChange={setOpen}
        contextSection={contextSection}
      />
    </CommandPaletteContext.Provider>
  )
}

export function useCommandPalette() {
  const ctx = useContext(CommandPaletteContext)
  if (!ctx)
    throw new Error(
      "useCommandPalette must be used within CommandPaletteProvider",
    )
  return ctx
}

/**
 * Contribute this route's context section to the palette (spec §4.1). The
 * section renders above Drawings and Go to while the caller stays mounted and
 * unregisters when it unmounts or passes null. Pass a memoized section — a
 * fresh object every render re-registers needlessly.
 */
export function usePaletteContextSection(
  section: PaletteContextSection | null,
) {
  const { registerContextSection } = useCommandPalette()
  useEffect(() => {
    if (!section) return
    return registerContextSection(section)
  }, [section, registerContextSection])
}
