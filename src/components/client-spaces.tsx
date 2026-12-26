import { Check, Lock, type LucideIcon } from "lucide-react"
import { useId } from "react"
import type { SharedSpace } from "@/features/spaces/shared-spaces"
import { PRIVATE_SPACE } from "@/features/spaces/space-ids"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"
import { spaceIcon } from "./space-icon"
import { sharedSpaceName } from "./space-label"

/**
 * Which Spaces an AI client may use: all (null), or the ones picked here.
 * An empty pick is not a valid choice yet, so callers keep submit disabled.
 */
export function ClientSpacesChoice({
  sharedSpaces,
  value,
  onChange,
}: {
  sharedSpaces: SharedSpace[]
  value: string[] | null
  onChange: (spaceIds: string[] | null) => void
}) {
  const group = useId()
  const options: { id: string; label: string; Icon: LucideIcon }[] = [
    { id: PRIVATE_SPACE, label: m.spaces_private(), Icon: Lock },
    ...sharedSpaces.map((space) => ({
      id: space.id,
      label: sharedSpaceName(space),
      Icon: spaceIcon(space),
    })),
  ]
  return (
    <fieldset className="min-w-0 text-sm">
      <legend className="mb-2 text-xs text-muted-foreground">
        {m.client_spaces_legend()}
      </legend>
      <div className="grid grid-cols-2 rounded-md bg-well p-0.5 shadow-well">
        {[
          { all: true, label: m.client_spaces_all() },
          { all: false, label: m.client_spaces_some() },
        ].map(({ all, label }) => (
          <label
            key={label}
            className="relative flex cursor-pointer items-center justify-center rounded-[5px] border border-transparent px-2 py-1.5 text-center text-[13px] pointer-coarse:min-h-10 text-muted-foreground transition-colors hover:text-foreground has-checked:border-keycap-border has-checked:bg-gradient-to-b has-checked:from-keycap-from has-checked:to-keycap-to has-checked:font-medium has-checked:text-foreground has-checked:shadow-keycap has-focus-visible:ring-2 has-focus-visible:ring-ring/30"
          >
            <input
              type="radio"
              name={group}
              className="sr-only"
              checked={all === (value === null)}
              onChange={() => onChange(all ? null : [])}
            />
            {label}
          </label>
        ))}
      </div>
      {value ? (
        // The margin and padding keep focus rings inside the scroll area. The
        // height ends partway through a row, to show there is more.
        <div className="-mx-1 mt-1 flex max-h-45 flex-wrap gap-2 overflow-y-auto p-1">
          {options.map(({ id, label, Icon }) => {
            const picked = value.includes(id)
            const PickIcon = picked ? Check : Icon
            return (
              <label
                key={id}
                className="relative flex h-8 max-w-full pointer-coarse:h-10 cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 text-[13px] text-foreground transition-colors hover:bg-accent has-checked:border-iris has-checked:bg-iris-muted has-checked:text-iris-strong has-focus-visible:ring-2 has-focus-visible:ring-ring/30"
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={picked}
                  onChange={() =>
                    onChange(
                      picked
                        ? value.filter((other) => other !== id)
                        : [...value, id],
                    )
                  }
                />
                <PickIcon
                  aria-hidden
                  className={cn(
                    "size-3.5 shrink-0",
                    !picked && "text-muted-foreground",
                  )}
                />
                <span title={label} className="truncate">
                  {label}
                </span>
              </label>
            )
          })}
        </div>
      ) : (
        // As tall as one row of Spaces, so the page doesn't jump.
        <p className="mt-1 flex min-h-10 items-center text-xs text-muted-foreground">
          {m.client_spaces_all_hint()}
        </p>
      )}
    </fieldset>
  )
}

/** The Spaces a connected client can use, by name, for its row in Settings. */
export function clientSpacesLabel(
  spaceIds: string[] | null,
  sharedSpaces: SharedSpace[],
): string {
  if (!spaceIds) return m.client_spaces_all()
  const names = [
    ...(spaceIds.includes(PRIVATE_SPACE) ? [m.spaces_private()] : []),
    ...sharedSpaces
      .filter((space) => spaceIds.includes(space.id))
      .map(sharedSpaceName),
  ]
  // Every Space it was limited to is gone, or the member left them.
  if (names.length === 0) return m.client_spaces_none()
  return new Intl.ListFormat(getLocale(), { type: "unit" }).format(names)
}
