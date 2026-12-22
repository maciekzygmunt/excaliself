import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { SpacePermission } from "@/features/spaces/space-ids"
import { m } from "@/paraglide/messages"

/** What a member may do in a shared space, for the space dialog and invites. */
export function PermissionSelect({
  label,
  value,
  onChange,
}: {
  label: string
  value: SpacePermission
  onChange: (permission: SpacePermission) => void
}) {
  return (
    <Select
      value={value}
      items={{
        edit: m.spaces_permission_edit(),
        view: m.spaces_permission_view(),
      }}
      onValueChange={(permission) => permission && onChange(permission)}
    >
      <SelectTrigger
        size="sm"
        aria-label={label}
        className="h-7 shrink-0 text-xs"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="edit">{m.spaces_permission_edit()}</SelectItem>
        <SelectItem value="view">{m.spaces_permission_view()}</SelectItem>
      </SelectContent>
    </Select>
  )
}
