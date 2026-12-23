import { Lock, type LucideIcon } from "lucide-react"
import { useId } from "react"
import type { SharedSpace } from "@/features/spaces/shared-spaces"
import { PRIVATE_SPACE } from "@/features/spaces/space-ids"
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
    <fieldset className="grid gap-1 text-sm">
      <legend className="mb-1 text-xs text-muted-foreground">
        {m.client_spaces_legend()}
      </legend>
      <label className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-accent">
        <input
          type="radio"
          name={group}
          className="mt-0.5 accent-iris"
          checked={value === null}
          onChange={() => onChange(null)}
        />
        <span>
          {m.client_spaces_all()}
          <span className="block text-xs text-muted-foreground">
            {m.client_spaces_all_hint()}
          </span>
        </span>
      </label>
      <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent">
        <input
          type="radio"
          name={group}
          className="accent-iris"
          checked={value !== null}
          onChange={() => onChange([])}
        />
        {m.client_spaces_some()}
      </label>
      {value && (
        <div className="ml-5 grid max-h-48 overflow-y-auto">
          {options.map(({ id, label, Icon }) => (
            <label
              key={id}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent"
            >
              <input
                type="checkbox"
                className="size-3.5 shrink-0 accent-iris"
                checked={value.includes(id)}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...value, id]
                      : value.filter((other) => other !== id),
                  )
                }
              />
              <Icon
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
                strokeWidth={2.25}
              />
              <span className="truncate">{label}</span>
            </label>
          ))}
        </div>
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
