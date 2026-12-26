import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronRight, Plus } from "lucide-react"
import { useState } from "react"
import { spaceIcon } from "@/components/space-icon"
import { sharedSpaceName } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import { UserAvatar } from "@/components/user-avatar"
import { userInitials } from "@/features/account/display-name"
import { currentUserQueryOptions } from "@/features/account/queries"
import { type AdminUser, usersQueryOptions } from "@/features/admin/queries"
import {
  type AdminSpace,
  adminSpacesQueryOptions,
} from "@/features/spaces/admin-queries"
import { m } from "@/paraglide/messages"
import { SpaceDialog } from "./SpaceDialog"

const AVATARS_SHOWN = 4

// Admin page for shared spaces. Each row opens the space's dialog; "New
// space" opens an empty one. A member sees a space's drawings only while
// they are in it.
export function SpacesSection() {
  const queryClient = useQueryClient()
  const { data: spaces = [] } = useQuery(adminSpacesQueryOptions())
  const { data: users = [] } = useQuery(usersQueryOptions())
  const [open, setOpen] = useState(false)
  // Kept across close so the dialog doesn't change during its exit.
  const [editing, setEditing] = useState<AdminSpace | null>(null)
  // Each open starts a fresh form.
  const [session, setSession] = useState(0)

  // The admin's own spaces drive their sidebar, so refetch those too.
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries(adminSpacesQueryOptions()),
      queryClient.invalidateQueries(currentUserQueryOptions()),
    ])
  const edit = (space: AdminSpace | null) => {
    setEditing(space)
    setSession((n) => n + 1)
    setOpen(true)
  }

  return (
    <section className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium text-foreground">
            {m.settings_nav_spaces()}
          </h2>
          <p className="text-xs text-muted-foreground">
            {m.settings_spaces_description()}
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => edit(null)}
          className="shrink-0 text-xs"
        >
          <Plus className="size-3.5" />
          {m.settings_spaces_new()}
        </Button>
      </div>

      <ul>
        {spaces.map((space, index) => (
          <li
            key={space.id}
            className={index === 0 ? "" : "border-t border-hairline"}
          >
            <SpaceRow space={space} users={users} onOpen={() => edit(space)} />
          </li>
        ))}
      </ul>

      <SpaceDialog
        key={session}
        open={open}
        space={editing}
        users={users}
        onOpenChange={setOpen}
        onSaved={refresh}
      />
    </section>
  )
}

function SpaceRow({
  space,
  users,
  onOpen,
}: {
  space: AdminSpace
  users: AdminUser[]
  onOpen: () => void
}) {
  const Icon = spaceIcon(space)
  const memberIds = new Set(space.members.map((member) => member.userId))
  const members = users.filter(
    (user) => user.role === "admin" || memberIds.has(user.id),
  )

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={2} />
      <span className="min-w-0 flex-1">
        <span
          title={sharedSpaceName(space)}
          className="block truncate text-sm text-foreground"
        >
          {sharedSpaceName(space)}
        </span>
        <span className="block text-xs text-muted-foreground tabular-nums">
          {m.settings_spaces_counts({
            members: members.length,
            items: space.itemCount,
          })}
        </span>
      </span>
      <span className="flex shrink-0 gap-1 max-sm:hidden">
        {members.slice(0, AVATARS_SHOWN).map((user) => (
          <UserAvatar
            key={user.id}
            initials={userInitials(user)}
            image={user.image}
          />
        ))}
      </span>
      {members.length > AVATARS_SHOWN && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums max-sm:hidden">
          +{members.length - AVATARS_SHOWN}
        </span>
      )}
      <ChevronRight
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground/50 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
      />
    </button>
  )
}
