import { useMutation } from "@tanstack/react-query"
import { Search } from "lucide-react"
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react"
import { toast } from "sonner"
import { SPACE_ICON_COMPONENTS, spaceIconKey } from "@/components/space-icon"
import { sharedSpaceName } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { UserAvatar } from "@/components/user-avatar"
import { userDisplayName, userInitials } from "@/features/account/display-name"
import type { AdminUser } from "@/features/admin/queries"
import type { AdminSpace } from "@/features/spaces/admin-queries"
import { deleteSpace, saveSpace } from "@/features/spaces/admin-server"
import {
  SPACE_ICONS,
  type SpaceIcon,
  type SpacePermission,
  TEAM_SPACE,
} from "@/features/spaces/space-ids"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { PermissionSelect } from "./PermissionSelect"

const MAX_SPACE_NAME = 60

/**
 * Creates a space (`space` null) or edits one: icon, name, and members in one
 * form that saves on Save. Admins are in every space, so they stay checked.
 */
export function SpaceDialog({
  open,
  space,
  users,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  space: AdminSpace | null
  users: AdminUser[]
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<unknown>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The form stays while the dialog fades out, or the dialog would collapse.
          Inert, so a late Enter can't save what was just cancelled. */}
      <DialogContent
        inert={!open}
        className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto sm:max-w-md"
      >
        <SpaceForm
          key={space?.id ?? "new"}
          space={space}
          users={users}
          onDone={() => onOpenChange(false)}
          onSaved={onSaved}
        />
      </DialogContent>
    </Dialog>
  )
}

function SpaceForm({
  space,
  users,
  onDone,
  onSaved,
}: {
  space: AdminSpace | null
  users: AdminUser[]
  onDone: () => void
  onSaved: () => Promise<unknown>
}) {
  const isTeam = space?.id === TEAM_SPACE
  const defaultName = space ? sharedSpaceName(space) : ""
  const [name, setName] = useState(defaultName)
  const [icon, setIcon] = useState<SpaceIcon>(
    space ? spaceIconKey(space) : "building",
  )
  // Each member's permission. Admins are always ticked, can edit, and can't be
  // changed, so only what the admin changes in the list is sent.
  const [initial] = useState(
    () =>
      new Map<string, SpacePermission>([
        ...(space?.members ?? []).map(
          (member) => [member.userId, member.permission] as const,
        ),
        ...users
          .filter((user) => user.role === "admin")
          .map((user) => [user.id, "edit"] as const),
      ]),
  )
  const [members, setMembers] = useState(initial)
  // What each unticked member had, so ticking them again gives it back.
  const unticked = useRef(new Map<string, SpacePermission>())
  const [query, setQuery] = useState("")

  const save = useMutation({
    mutationFn: () =>
      saveSpace({
        data: {
          id: space?.id,
          // An unrenamed Team keeps its translated default.
          name:
            isTeam && space.name === null && name.trim() === defaultName
              ? null
              : name.trim(),
          icon,
          set: [...members]
            .filter(([id, permission]) => initial.get(id) !== permission)
            .map(([userId, permission]) => ({ userId, permission })),
          remove: [...initial.keys()].filter((id) => !members.has(id)),
        },
      }),
    onSuccess: onDone,
    onError: () => toast.error(m.settings_spaces_failed()),
    onSettled: onSaved,
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteSpace({ data: { id } }),
    onSuccess: onDone,
    onError: () => toast.error(m.settings_spaces_failed()),
    onSettled: onSaved,
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim()) save.mutate()
  }
  /** Null takes them out of the space. */
  const setMember = (userId: string, permission: SpacePermission | null) =>
    setMembers((current) => {
      const next = new Map(current)
      if (permission) next.set(userId, permission)
      else next.delete(userId)
      return next
    })

  /** Enter in the search or on a checkbox would submit the form. */
  const keepEnterFromSaving = (e: KeyboardEvent) => {
    if (e.key === "Enter" && e.target instanceof HTMLInputElement)
      e.preventDefault()
  }

  const needle = query.trim().toLowerCase()
  const shown = needle
    ? users.filter((user) =>
        `${user.name} ${user.email}`.toLowerCase().includes(needle),
      )
    : users
  const empty = !space || space.itemCount === 0

  return (
    <form onSubmit={onSubmit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>
          {space ? m.settings_spaces_edit() : m.settings_spaces_new()}
        </DialogTitle>
      </DialogHeader>

      <div className="grid gap-2">
        <label
          htmlFor="space-name"
          className="text-xs font-medium text-muted-foreground"
        >
          {m.settings_spaces_name()}
        </label>
        <Input
          id="space-name"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={MAX_SPACE_NAME}
          className="h-8"
        />
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-xs font-medium text-muted-foreground">
          {m.settings_spaces_icon()}
        </legend>
        <div className="grid grid-cols-10 gap-1">
          {SPACE_ICONS.map((key, index) => {
            const Icon = SPACE_ICON_COMPONENTS[key]
            return (
              <button
                key={key}
                type="button"
                aria-label={m.settings_spaces_icon_option({
                  number: index + 1,
                })}
                aria-pressed={icon === key}
                onClick={() => setIcon(key)}
                className={cn(
                  "flex aspect-square items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-iris-ring",
                  icon === key &&
                    "bg-iris-muted text-iris ring-1 ring-iris-ring hover:bg-iris-muted hover:text-iris",
                )}
              >
                <Icon className="size-4" strokeWidth={2} />
              </button>
            )
          })}
        </div>
      </fieldset>

      <fieldset className="grid gap-2" onKeyDown={keepEnterFromSaving}>
        <legend className="mb-2 flex w-full items-baseline justify-between text-xs font-medium text-muted-foreground">
          <span>
            {m.settings_spaces_members()}
            <span className="ml-1.5 text-muted-foreground/60 tabular-nums">
              {members.size}
            </span>
          </span>
          <span className="font-normal text-muted-foreground/60">
            {m.settings_spaces_admins_note()}
          </span>
        </legend>
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/60"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={m.settings_spaces_search()}
            aria-label={m.settings_spaces_search()}
            className="h-8 pl-8"
          />
        </div>
        <ul className="-mx-1 max-h-60 overflow-y-auto">
          {shown.map((user) => {
            const admin = user.role === "admin"
            const permission = members.get(user.id)
            return (
              <li
                key={user.id}
                className={cn(
                  "flex items-center gap-2 rounded-md px-1",
                  !admin && "hover:bg-accent",
                )}
              >
                <label
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-3 py-1.5",
                    admin ? "cursor-default" : "cursor-pointer",
                  )}
                >
                  <input
                    type="checkbox"
                    className="size-3.5 accent-iris"
                    checked={permission !== undefined}
                    disabled={admin}
                    onChange={() => {
                      if (permission) {
                        unticked.current.set(user.id, permission)
                        setMember(user.id, null)
                      } else {
                        setMember(
                          user.id,
                          unticked.current.get(user.id) ?? "edit",
                        )
                      }
                    }}
                  />
                  <UserAvatar
                    initials={userInitials(user)}
                    image={user.image}
                    className="size-6"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-foreground">
                      {userDisplayName(user)}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {user.email}
                    </span>
                  </span>
                  {admin && (
                    <span className="shrink-0 text-[11px] text-muted-foreground/70">
                      {m.settings_spaces_admin_always()}
                    </span>
                  )}
                </label>
                {!admin && permission && (
                  <PermissionSelect
                    label={m.settings_spaces_permission_for({
                      name: userDisplayName(user),
                    })}
                    value={permission}
                    onChange={(next) => setMember(user.id, next)}
                  />
                )}
              </li>
            )
          })}
          {shown.length === 0 && (
            <li className="px-1 py-3 text-center text-xs text-muted-foreground">
              {m.settings_spaces_no_match()}
            </li>
          )}
        </ul>
      </fieldset>

      <DialogFooter className="items-center sm:justify-between">
        {!space || isTeam ? (
          <span />
        ) : empty ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={remove.isPending}
            onClick={() => remove.mutate(space.id)}
            className="text-destructive hover:text-destructive"
          >
            {m.settings_spaces_delete()}
          </Button>
        ) : (
          // A disabled button shows no tooltip, so the reason is plain text.
          <span className="text-[11px] text-muted-foreground/70">
            {m.settings_spaces_delete_not_empty()}
          </span>
        )}
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onDone}>
            {m.dialog_cancel()}
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={!name.trim() || save.isPending}
          >
            {m.settings_spaces_save()}
          </Button>
        </div>
      </DialogFooter>
    </form>
  )
}
