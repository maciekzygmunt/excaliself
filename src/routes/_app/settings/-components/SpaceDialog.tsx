import { useMutation } from "@tanstack/react-query"
import { ChevronDown, MoreHorizontal, Undo2 } from "lucide-react"
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react"
import { toast } from "sonner"
import { SPACE_ICON_COMPONENTS, spaceIconKey } from "@/components/space-icon"
import { sharedSpaceName } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { userDisplayName } from "@/features/account/display-name"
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
import { matchesPerson, PersonCell } from "./PersonCell"
import { SearchField } from "./SearchField"
import { Segmented } from "./Segmented"

const MAX_SPACE_NAME = 60

type Tab = "members" | "everyone" | "changed"

const PERMISSION_LABELS: Record<SpacePermission, () => string> = {
  edit: m.spaces_permission_edit,
  view: m.spaces_permission_view,
}

/**
 * Creates a space (`space` null) or edits one: icon, name and members in one
 * form that saves on Save. Admins are in every space, so it doesn't list them.
 * Key it per open, so each one starts from the space as it is then.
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
  const isTeam = space?.id === TEAM_SPACE
  const defaultName = space ? sharedSpaceName(space) : ""
  const defaultIcon = space ? spaceIconKey(space) : "building"
  const [name, setName] = useState(defaultName)
  // A new space starts at its name, an existing one at the people search.
  const focusRef = useRef<HTMLInputElement>(null)
  const [icon, setIcon] = useState<SpaceIcon>(defaultIcon)

  const people = users.filter((user) => user.role !== "admin")
  const adminCount = users.length - people.length
  // As it was when the dialog opened: only what differs from it is sent.
  const [initial] = useState(
    () =>
      new Map(
        space?.members.map(({ userId, permission }) => [userId, permission]),
      ),
  )
  const [members, setMembers] = useState(initial)
  const isChanged = (id: string) => initial.get(id) !== members.get(id)
  const changed = people.filter((user) => isChanged(user.id))
  const added = changed.filter((user) => !initial.has(user.id)).length
  const removed = changed.filter((user) => !members.has(user.id)).length

  const [tab, setTab] = useState<Tab>(initial.size > 0 ? "members" : "everyone")
  const [query, setQuery] = useState("")
  const shown = people.filter(
    (user) =>
      matchesPerson(user, query) &&
      (tab === "everyone" ||
        (tab === "changed"
          ? isChanged(user.id)
          : // Someone just removed stays, so a slip is one click to undo.
            members.has(user.id) || initial.has(user.id))),
  )

  /** Null takes them out of the space. */
  const setPermission = (
    changing: AdminUser[],
    next: (id: string) => SpacePermission | null | undefined,
  ) => {
    const draft = new Map(members)
    for (const { id } of changing) {
      const permission = next(id)
      if (permission) draft.set(id, permission)
      else draft.delete(id)
    }
    setMembers(draft)
  }
  const undo = (changing: AdminUser[]) =>
    setPermission(changing, (id) => initial.get(id))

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
          set: changed.flatMap(({ id }) => {
            const permission = members.get(id)
            return permission ? [{ userId: id, permission }] : []
          }),
          remove: changed.filter(({ id }) => !members.has(id)).map((u) => u.id),
        },
      }),
    onSuccess: () => {
      toast.success(
        space
          ? m.settings_spaces_saved({ space: name.trim() })
          : m.settings_spaces_created({ space: name.trim() }),
      )
      onOpenChange(false)
    },
    onError: () => toast.error(m.settings_spaces_failed()),
    onSettled: onSaved,
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteSpace({ data: { id } }),
    onSuccess: () => onOpenChange(false),
    onError: () => toast.error(m.settings_spaces_failed()),
    onSettled: onSaved,
  })

  const dirty =
    changed.length > 0 || name.trim() !== defaultName || icon !== defaultIcon

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim() && dirty && !save.isPending) save.mutate()
  }
  /** Enter in the search would submit the form. */
  const keepEnterFromSaving = (e: KeyboardEvent) => {
    if (e.key === "Enter" && e.target instanceof HTMLInputElement)
      e.preventDefault()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next, { reason }) => {
        // A stray click outside must not throw away unsaved changes.
        if (reason === "outside-press" && dirty) return
        onOpenChange(next)
      }}
    >
      {/* Inert while it fades out, so a late Enter can't save what was just
          cancelled. */}
      <DialogContent
        inert={!open}
        focusRef={focusRef}
        className="gap-0 p-0 sm:max-w-xl"
      >
        <form
          onSubmit={onSubmit}
          className="flex h-[min(680px,calc(100dvh-4rem))] min-w-0 flex-col"
        >
          <DialogTitle className="sr-only">
            {space ? m.settings_spaces_edit() : m.settings_spaces_new()}
          </DialogTitle>
          <div className="flex items-center gap-2 px-5 pt-5 pr-12">
            <IconPicker icon={icon} onChange={setIcon} />
            <Input
              ref={space ? undefined : focusRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={MAX_SPACE_NAME}
              placeholder={m.settings_spaces_name()}
              aria-label={m.settings_spaces_name()}
              className="h-8 font-medium"
            />
            {space && !isTeam && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={m.settings_spaces_actions()}
                      className="text-muted-foreground"
                    />
                  }
                >
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={space.itemCount > 0 || remove.isPending}
                    onClick={() => remove.mutate(space.id)}
                    className="text-[13px]"
                  >
                    {m.settings_spaces_delete()}
                  </DropdownMenuItem>
                  {space.itemCount > 0 && (
                    <p className="px-2 pb-1.5 text-xs text-muted-foreground">
                      {m.settings_spaces_delete_not_empty()}
                    </p>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>

          <div
            className="flex flex-wrap items-center gap-2 px-5 pt-4 pb-3"
            onKeyDown={keepEnterFromSaving}
          >
            <SearchField
              value={query}
              onChange={setQuery}
              label={m.settings_spaces_search()}
              ref={space ? focusRef : undefined}
              className="min-w-40 flex-1"
            />
            <Segmented<Tab>
              label={m.settings_spaces_show()}
              value={tab}
              onChange={setTab}
              className="h-8 max-sm:w-full"
              options={[
                {
                  value: "members",
                  label: (
                    <>
                      {m.settings_spaces_members()}
                      <span className="ml-1 tabular-nums text-faint-foreground">
                        {people.filter((user) => members.has(user.id)).length}
                      </span>
                    </>
                  ),
                },
                { value: "everyone", label: m.settings_spaces_everyone() },
                {
                  value: "changed",
                  label: (
                    <>
                      {m.settings_spaces_changed()}
                      {changed.length > 0 && (
                        <span className="ml-1 font-medium text-iris-strong tabular-nums">
                          {changed.length}
                        </span>
                      )}
                    </>
                  ),
                },
              ]}
            />
          </div>

          <div className="flex h-9 shrink-0 items-center pointer-coarse:h-11 justify-between border-y border-hairline bg-muted/40 pr-3 pl-5 text-xs text-muted-foreground">
            <span className="tabular-nums">
              {m.settings_spaces_people({ count: shown.length })}
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={shown.length === 0}
                render={
                  <button
                    type="button"
                    className="touch-target h-7 rounded-md px-2 font-medium text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
                  />
                }
              >
                {m.settings_spaces_change_all({ count: shown.length })}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                {(["edit", "view"] as const).map((permission) => (
                  <DropdownMenuItem
                    key={permission}
                    onClick={() => setPermission(shown, () => permission)}
                    className="text-[13px]"
                  >
                    {PERMISSION_LABELS[permission]()}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setPermission(shown, () => null)}
                  className="text-[13px]"
                >
                  {m.settings_spaces_remove_member()}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => undo(shown)}
                  className="text-[13px]"
                >
                  {m.settings_spaces_undo_changes()}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <ul className="scrollbar-subtle flex-1 overflow-y-auto px-3 py-1.5">
            {shown.map((user) => (
              <MemberRow
                key={user.id}
                user={user}
                from={initial.get(user.id)}
                permission={members.get(user.id)}
                onChange={(permission) =>
                  setPermission([user], () => permission)
                }
              />
            ))}
            {shown.length === 0 && (
              <li className="py-16 text-center text-[13px] text-muted-foreground">
                {query
                  ? m.settings_spaces_no_match()
                  : tab === "changed"
                    ? m.settings_spaces_no_changes()
                    : m.settings_spaces_no_members()}
                {tab === "members" && (
                  <button
                    type="button"
                    onClick={() => setTab("everyone")}
                    className="touch-target mx-auto mt-2 block font-medium text-iris hover:text-iris-strong"
                  >
                    {m.settings_spaces_search_everyone()}
                  </button>
                )}
              </li>
            )}
          </ul>

          <div className="flex min-h-15 shrink-0 items-center justify-between gap-3 border-t border-border px-5 py-3 pointer-coarse:max-sm:flex-wrap">
            {changed.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("")
                  setTab("changed")
                }}
                className="touch-target flex flex-wrap gap-x-2 text-left text-xs font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
              >
                {added > 0 && (
                  <span>{m.settings_spaces_count_added({ count: added })}</span>
                )}
                {removed > 0 && (
                  <span>
                    {m.settings_spaces_count_removed({ count: removed })}
                  </span>
                )}
                {changed.length > added + removed && (
                  <span>
                    {m.settings_spaces_count_changed({
                      count: changed.length - added - removed,
                    })}
                  </span>
                )}
              </button>
            ) : (
              <p className="text-xs text-muted-foreground">
                {m.settings_spaces_admins_always({ count: adminCount })}
              </p>
            )}
            <div className="ml-auto flex shrink-0 gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                {m.dialog_cancel()}
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={!name.trim() || !dirty || save.isPending}
              >
                {!space
                  ? m.settings_spaces_create()
                  : changed.length > 0
                    ? m.settings_spaces_save_changes({ count: changed.length })
                    : m.settings_spaces_save()}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function MemberRow({
  user,
  from,
  permission,
  onChange,
}: {
  user: AdminUser
  /** What they had when the dialog opened. */
  from: SpacePermission | undefined
  permission: SpacePermission | undefined
  onChange: (permission: SpacePermission | undefined) => void
}) {
  const name = userDisplayName(user)
  return (
    <li className="flex h-12 items-center gap-2 rounded-md px-2 [contain-intrinsic-block-size:48px] [content-visibility:auto] hover:bg-accent">
      <span className="min-w-0 flex-1">
        <PersonCell user={user} muted={!permission} />
      </span>
      {from !== permission && (
        <span className="flex shrink-0 animate-in items-center gap-1 text-xs text-iris-strong duration-150 fade-in-0 slide-in-from-right-1 motion-reduce:animate-none">
          <span className="pointer-coarse:max-sm:sr-only">
            {from === undefined
              ? m.settings_spaces_was_out()
              : from === "edit"
                ? m.settings_spaces_was_edit()
                : m.settings_spaces_was_view()}
          </span>
          <button
            type="button"
            aria-label={m.settings_spaces_undo_for({ name })}
            onClick={() => onChange(from)}
            className="flex size-6 pointer-coarse:size-11 items-center justify-center rounded-md outline-none hover:bg-iris-muted focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Undo2 className="size-3.5" />
          </button>
        </span>
      )}
      {permission ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label={`${m.settings_spaces_permission_for({ name })}: ${PERMISSION_LABELS[permission]()}`}
                className="flex h-7 pointer-coarse:h-11 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent"
              />
            }
          >
            {PERMISSION_LABELS[permission]()}
            <ChevronDown className="size-3 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuRadioGroup
              value={permission}
              onValueChange={(next: SpacePermission) => onChange(next)}
            >
              {(["edit", "view"] as const).map((option) => (
                <DropdownMenuRadioItem
                  key={option}
                  value={option}
                  closeOnClick
                  className="text-[13px]"
                >
                  {PERMISSION_LABELS[option]()}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => onChange(undefined)}
              className="text-[13px]"
            >
              {m.settings_spaces_remove_member()}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button
          type="button"
          size="sm"
          aria-label={m.settings_spaces_add_person({ name })}
          className="h-7 text-xs"
          // Someone just removed gets back what they had.
          onClick={() => onChange(from ?? "edit")}
        >
          {m.settings_spaces_add()}
        </Button>
      )}
    </li>
  )
}

function IconPicker({
  icon,
  onChange,
}: {
  icon: SpaceIcon
  onChange: (icon: SpaceIcon) => void
}) {
  const Current = SPACE_ICON_COMPONENTS[icon]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            aria-label={m.settings_spaces_icon()}
            className="text-iris"
          />
        }
      >
        <Current strokeWidth={2} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="grid grid-cols-5 gap-0.5">
        {SPACE_ICONS.map((key, index) => {
          const Icon = SPACE_ICON_COMPONENTS[key]
          return (
            <DropdownMenuItem
              key={key}
              aria-label={m.settings_spaces_icon_option({ number: index + 1 })}
              aria-current={key === icon}
              onClick={() => onChange(key)}
              className={cn(
                "size-8 justify-center p-0 pointer-coarse:size-10",
                key === icon && "bg-iris-muted",
              )}
            >
              <Icon
                strokeWidth={2}
                className={key === icon ? "text-iris" : undefined}
              />
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
