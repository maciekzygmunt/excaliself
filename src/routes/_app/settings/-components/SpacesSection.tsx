import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Building2, Pencil, Trash2, Users } from "lucide-react"
import { type FormEvent, useState } from "react"
import { toast } from "sonner"
import { sharedSpaceName } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { userDisplayName } from "@/features/account/display-name"
import { currentUserQueryOptions } from "@/features/account/queries"
import { type AdminUser, usersQueryOptions } from "@/features/admin/queries"
import {
  type AdminSpace,
  adminSpacesQueryOptions,
} from "@/features/spaces/admin-queries"
import {
  addSpaceMember,
  createSpace,
  deleteSpace,
  removeSpaceMember,
  renameSpace,
} from "@/features/spaces/admin-server"
import { TEAM_SPACE } from "@/features/spaces/space-ids"
import { m } from "@/paraglide/messages"

const MAX_SPACE_NAME = 60

// Admin page for shared spaces: make, rename, and delete them, and pick who
// is in each. A member sees a space's drawings only while they are in it.
export function SpacesSection() {
  const queryClient = useQueryClient()
  const { data: spaces = [] } = useQuery(adminSpacesQueryOptions())
  const { data: users = [] } = useQuery(usersQueryOptions())
  const [name, setName] = useState("")

  // The admin's own spaces drive their sidebar, so refetch those too.
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries(adminSpacesQueryOptions()),
      queryClient.invalidateQueries(currentUserQueryOptions()),
    ])
  const create = useMutation({
    mutationFn: (spaceName: string) =>
      createSpace({ data: { name: spaceName } }),
    onSuccess: () => setName(""),
    onError: () => toast.error(m.settings_spaces_failed()),
    onSettled: refresh,
  })

  const onCreate = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (trimmed) create.mutate(trimmed)
  }

  return (
    <section className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      <div className="mb-4">
        <h2 className="text-sm font-medium text-foreground">
          {m.settings_nav_spaces()}
        </h2>
        <p className="text-xs text-muted-foreground">
          {m.settings_spaces_description()}
        </p>
      </div>

      <form onSubmit={onCreate} className="mb-4 flex items-center gap-2">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={MAX_SPACE_NAME}
          placeholder={m.settings_spaces_name_placeholder()}
          aria-label={m.settings_spaces_name_placeholder()}
          className="h-8"
        />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={!name.trim() || create.isPending}
          className="h-8 shrink-0 px-3 text-xs"
        >
          {m.settings_spaces_create()}
        </Button>
      </form>

      <div>
        {spaces.map((space, index) => (
          <SpaceRow
            key={space.id}
            space={space}
            users={users}
            first={index === 0}
            onChanged={refresh}
          />
        ))}
      </div>
    </section>
  )
}

function SpaceRow({
  space,
  users,
  first,
  onChanged,
}: {
  space: AdminSpace
  users: AdminUser[]
  first: boolean
  onChanged: () => Promise<unknown>
}) {
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState("")
  const label = sharedSpaceName(space)
  const isTeam = space.id === TEAM_SPACE
  const members = new Set(space.memberIds)
  const Icon = isTeam ? Users : Building2

  const rename = useMutation({
    mutationFn: (newName: string) =>
      renameSpace({ data: { id: space.id, name: newName } }),
    onSuccess: () => setRenaming(false),
    onError: () => toast.error(m.settings_spaces_failed()),
    onSettled: onChanged,
  })
  const remove = useMutation({
    mutationFn: () => deleteSpace({ data: { id: space.id } }),
    onError: () => toast.error(m.settings_spaces_failed()),
    onSettled: onChanged,
  })
  const toggleMember = useMutation({
    mutationFn: ({ userId, add }: { userId: string; add: boolean }) =>
      (add ? addSpaceMember : removeSpaceMember)({
        data: { spaceId: space.id, userId },
      }),
    onError: () => toast.error(m.settings_spaces_failed()),
    onSettled: onChanged,
  })

  const onRename = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = draft.trim()
    if (trimmed) rename.mutate(trimmed)
  }

  return (
    <div
      className={`flex items-center justify-between gap-3 py-2.5 ${
        first ? "" : "border-t border-border/60"
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
        {renaming ? (
          <form onSubmit={onRename} className="flex flex-1 items-center gap-2">
            <Input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setRenaming(false)
              }}
              maxLength={MAX_SPACE_NAME}
              aria-label={m.settings_spaces_rename()}
              className="h-7"
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={!draft.trim() || rename.isPending}
              className="h-7 px-2.5 text-xs"
            >
              {m.settings_spaces_save()}
            </Button>
          </form>
        ) : (
          <div className="min-w-0">
            <p className="truncate text-sm text-foreground">{label}</p>
            <p className="text-[11px] text-muted-foreground/70">
              {m.settings_spaces_counts({
                members: members.size,
                items: space.itemCount,
              })}
            </p>
          </div>
        )}
      </div>

      {!renaming && (
        <div className="flex shrink-0 items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger className="rounded px-1.5 py-1 text-xs text-muted-foreground transition-all hover:bg-muted hover:text-foreground">
              {m.settings_spaces_members()}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 w-60">
              {users.map((user) => (
                <DropdownMenuCheckboxItem
                  key={user.id}
                  checked={members.has(user.id)}
                  // Keeps the menu open while picking several members.
                  closeOnClick={false}
                  onCheckedChange={(add) =>
                    toggleMember.mutate({ userId: user.id, add })
                  }
                >
                  <span className="truncate">{userDisplayName(user)}</span>
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <button
            type="button"
            aria-label={m.settings_spaces_rename()}
            onClick={() => {
              setDraft(label)
              setRenaming(true)
            }}
            className="rounded p-1.5 text-muted-foreground transition-all hover:bg-muted hover:text-foreground"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          {!isTeam && (
            <button
              type="button"
              aria-label={m.settings_spaces_delete()}
              title={
                space.itemCount > 0
                  ? m.settings_spaces_delete_not_empty()
                  : undefined
              }
              disabled={space.itemCount > 0 || remove.isPending}
              onClick={() => remove.mutate()}
              className="rounded p-1.5 text-muted-foreground transition-all hover:bg-muted hover:text-destructive disabled:pointer-events-none disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
