import type { SharedSpace } from "@/features/spaces/shared-spaces"
import { m } from "@/paraglide/messages"
import { sharedSpaceName } from "./space-label"

/** The member's shared spaces as a radio list, for a move with no target yet. */
export function SpaceChoice({
  spaces,
  value,
  onChange,
}: {
  spaces: SharedSpace[]
  value: string | null
  onChange: (space: string) => void
}) {
  return (
    <fieldset className="grid gap-1">
      <legend className="sr-only">{m.spaces_pick()}</legend>
      {spaces.map((space) => (
        <label
          key={space.id}
          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent has-checked:bg-iris-muted"
        >
          <input
            type="radio"
            name="move-space"
            className="accent-iris"
            checked={value === space.id}
            onChange={() => onChange(space.id)}
          />
          <span className="truncate">{sharedSpaceName(space)}</span>
        </label>
      ))}
    </fieldset>
  )
}
