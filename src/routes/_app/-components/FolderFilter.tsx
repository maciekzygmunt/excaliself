import { Combobox } from "@base-ui/react/combobox"
import { Check, ChevronDown, Folder as FolderIcon, Search } from "lucide-react"
import { useMemo, useRef, useState } from "react"
import {
  type GalleryScope,
  scopedFolderId,
} from "@/components/drawing-gallery/browse"
import { FILTER_TRIGGER_CLASS, FilterChip } from "@/components/filter-chip"
import type { Folder } from "@/features/folders/queries"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { buildTree, type TreeNode } from "./sidebar/tree"

type Option = {
  id: string
  scope: GalleryScope
  name: string
  /** Names of the folders above it, top first. */
  parents: string[]
}

/** The folders in the sidebar's order, each right after its parent. */
function folderOptions(nodes: TreeNode[], parents: string[] = []): Option[] {
  return nodes.flatMap((node) => {
    if (node.type !== "folder") return []
    const { id, name } = node.folder
    return [
      { id, scope: { folderId: id }, name, parents },
      ...folderOptions(node.children, [...parents, name]),
    ]
  })
}

const pathOf = ({ name, parents }: Option) => [...parents, name].join(" / ")

// Deeper folders stay at this indent, so their names keep some room.
const MAX_INDENT = 6

/** All drawings' folder filter: a button that opens a searchable folder list. */
export function FolderFilter({
  folders,
  scope,
  onScopeChange,
}: {
  folders: Folder[]
  scope: GalleryScope
  onScopeChange: (scope: GalleryScope) => void
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [searching, setSearching] = useState(false)
  const { contains } = Combobox.useFilter()

  const options: Option[] = [
    { id: "all", scope: "all", name: m.gallery_filter_all(), parents: [] },
    {
      id: "unfiled",
      scope: "unfiled",
      name: m.gallery_filter_unfiled(),
      parents: [],
    },
    ...useMemo(() => folderOptions(buildTree(folders, [])), [folders]),
  ]
  const selectedId = scopedFolderId(scope) ?? scope
  const selected = options.find((option) => option.id === selectedId) ?? null
  const active = scope !== "all" && selected !== null

  // Words can name the parents too ("platform arch"), but one has to match the
  // folder itself, or a parent's name would bring its whole subtree.
  const matches = (option: Option, query: string) => {
    const words = query.trim().split(/\s+/)
    return (
      words.some((word) => contains(option.name, word)) &&
      words.every((word) => contains(pathOf(option), word))
    )
  }

  return (
    <Combobox.Root
      items={options}
      value={selected}
      onValueChange={(option) => option && onScopeChange(option.scope)}
      isItemEqualToValue={(a, b) => a.id === b.id}
      itemToStringLabel={(option) => option.name}
      filter={matches}
      onInputValueChange={(query) => setSearching(query.trim() !== "")}
      autoHighlight
    >
      <FilterChip
        label={m.gallery_filter_folder()}
        active={active}
        onClear={() => {
          // The clear button goes away and would take the focus with it.
          triggerRef.current?.focus()
          onScopeChange("all")
        }}
      >
        <Combobox.Trigger
          ref={triggerRef}
          aria-label={m.gallery_filter_label()}
          title={active ? pathOf(selected) : undefined}
          // Letters on the closed button are the app's shortcuts; Base UI would
          // pick a folder by them.
          onKeyDown={(event) => {
            if (event.key.length === 1 && event.key !== " ")
              event.preventBaseUIHandler()
          }}
          className={FILTER_TRIGGER_CLASS}
        >
          {active ? (
            <>
              <FolderIcon aria-hidden className="size-3.5 shrink-0" />
              <span className="max-w-48 truncate">{selected.name}</span>
            </>
          ) : (
            <>
              {m.gallery_filter_folder()}
              <ChevronDown aria-hidden className="size-3.5 opacity-60" />
            </>
          )}
        </Combobox.Trigger>
      </FilterChip>
      <Combobox.Portal>
        <Combobox.Positioner
          align="start"
          sideOffset={4}
          className="isolate z-50 outline-none"
        >
          <Combobox.Popup
            aria-label={m.gallery_filter_label()}
            className="w-80 max-w-(--available-width) origin-(--transform-origin) overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-popover outline-none ease-enter data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
          >
            <div className="flex h-9 items-center gap-2 border-b pointer-coarse:h-10 border-hairline px-3">
              <Search
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground"
              />
              <Combobox.Input
                aria-label={m.palette_search_folders()}
                placeholder={m.palette_search_folders()}
                className="min-w-0 flex-1 self-stretch bg-transparent text-base outline-none placeholder:text-muted-foreground/60 md:text-[13px]"
              />
            </div>
            <Combobox.Empty>
              <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">
                {m.palette_no_results()}
              </p>
            </Combobox.Empty>
            <Combobox.List className="scrollbar-subtle max-h-[min(20rem,calc(var(--available-height)-2.5rem))] scroll-py-1 overflow-y-auto overscroll-contain p-1 empty:p-0">
              {(option: Option) => (
                <Combobox.Item
                  key={option.id}
                  value={option}
                  aria-label={pathOf(option)}
                  title={pathOf(option)}
                  className="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-[13px] pointer-coarse:min-h-9.5 outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                  style={
                    searching
                      ? undefined
                      : {
                          paddingLeft:
                            8 +
                            16 * Math.min(option.parents.length, MAX_INDENT),
                        }
                  }
                >
                  {typeof option.scope === "object" && (
                    <FolderIcon
                      aria-hidden
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{option.name}</span>
                    {searching && option.parents.length > 0 && (
                      <ParentPath parents={option.parents} />
                    )}
                  </span>
                  <Combobox.ItemIndicator>
                    <Check aria-hidden className="size-3.5" />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}

/** The nearest parent keeps its room: it tells same-named folders apart. */
function ParentPath({ parents }: { parents: string[] }) {
  const above = parents.slice(0, -1)
  return (
    <span className="flex text-[11px] text-muted-foreground">
      {above.length > 0 && (
        <span className="truncate">{above.join(" / ")}</span>
      )}
      <span
        className={cn("truncate", above.length > 0 && "max-w-2/3 shrink-0")}
      >
        {above.length > 0 && <>&nbsp;/ </>}
        {parents.at(-1)}
      </span>
    </span>
  )
}
