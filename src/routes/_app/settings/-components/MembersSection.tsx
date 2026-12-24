import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Check, ChevronDown, type LucideIcon, UserPlus, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { spaceIcon } from "@/components/space-icon"
import { sharedSpaceName } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Sheet, SheetContent } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { currentUserQueryOptions } from "@/features/account/queries"
import { type AdminUser, usersQueryOptions } from "@/features/admin/queries"
import { adminIds, isLastAdmin, type Role } from "@/features/admin/roles"
import { pendingPasswordResetsQueryOptions } from "@/features/password-resets/queries"
import {
  type AdminSpace,
  adminSpacesQueryOptions,
} from "@/features/spaces/admin-queries"
import type { SpacePermission } from "@/features/spaces/space-ids"
import { useDelayedVisible } from "@/hooks/use-delayed-visible"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { joinedDate, MemberPanel } from "./MemberPanel"
import { matchesPerson, PersonCell } from "./PersonCell"
import { SearchField } from "./SearchField"

type SpaceAccess = { space: AdminSpace; permission: SpacePermission }

// Below sm only the name and role fit.
const ROW =
  "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-2 sm:grid-cols-[minmax(0,1fr)_150px_76px_92px]"

/**
 * Every member in one searchable table. A row opens that member in a side
 * panel, where the changes are made.
 */
export function MembersSection({ ssoOnly = false }: { ssoOnly?: boolean }) {
  const { data: users, isPending } = useQuery(usersQueryOptions())
  const { data: spaces = [] } = useQuery(adminSpacesQueryOptions())
  const { data: currentUser } = useQuery(currentUserQueryOptions())
  const { data: pendingResets } = useQuery(pendingPasswordResetsQueryOptions())
  const showSkeleton = useDelayedVisible(isPending)
  const searchRef = useSlashFocus()

  const [query, setQuery] = useState("")
  const [role, setRole] = useState<Role | "reset" | null>(null)
  const [spaceId, setSpaceId] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  // As last seen, so the panel keeps its content while it closes on a delete.
  const [picked, setPicked] = useState<AdminUser | null>(null)

  const accessByUser = useMemo(() => {
    const map = new Map<string, SpaceAccess[]>()
    for (const space of spaces)
      for (const { userId, permission } of space.members) {
        const access = map.get(userId)
        if (access) access.push({ space, permission })
        else map.set(userId, [{ space, permission }])
      }
    return map
  }, [spaces])

  if (isPending) return showSkeleton ? <MembersSkeleton /> : null
  if (!users) return null

  const admins = adminIds(users)
  const resetIds = new Set(pendingResets?.map((reset) => reset.userId))
  // Admins are in every space without a member row.
  const isInSpace = (user: AdminUser, id: string) =>
    user.role === "admin" ||
    accessByUser.get(user.id)?.some(({ space }) => space.id === id)
  const shown = users.filter(
    (user) =>
      matchesPerson(user, query) &&
      (!role ||
        (role === "reset" ? resetIds.has(user.id) : user.role === role)) &&
      (!spaceId || isInSpace(user, spaceId)),
  )
  const member = users.find((user) => user.id === picked?.id) ?? picked

  return (
    <section className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      <div className="mb-4 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium text-foreground">
            {m.settings_nav_members()}
          </h2>
          <p className="text-xs text-muted-foreground tabular-nums">
            {shown.length === users.length
              ? m.settings_members_count({ count: users.length })
              : m.settings_members_shown({
                  shown: shown.length,
                  total: users.length,
                })}
          </p>
        </div>
        <Button
          size="sm"
          className="text-xs"
          nativeButton={false}
          render={<Link to="/settings/invites" />}
        >
          <UserPlus className="size-3.5" />
          {m.settings_members_invite()}
        </Button>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchField
          ref={searchRef}
          value={query}
          onChange={setQuery}
          label={m.settings_members_search()}
          className="w-full sm:w-60"
        />
        <FilterMenu
          label={m.settings_members_role()}
          value={role}
          options={[
            { value: "admin", label: m.settings_members_admins() },
            { value: "user", label: m.settings_nav_members() },
            ...(ssoOnly
              ? []
              : [
                  {
                    value: "reset" as const,
                    label: m.settings_members_reset_pending(),
                  },
                ]),
          ]}
          onChange={setRole}
        />
        <FilterMenu
          label={m.settings_members_space()}
          value={spaceId}
          options={spaces.map((space) => ({
            value: space.id,
            label: sharedSpaceName(space),
            icon: spaceIcon(space),
          }))}
          onChange={setSpaceId}
        />
      </div>

      <div
        aria-hidden
        className={cn(
          ROW,
          "sticky top-0 z-10 h-8 border-b border-border bg-panel text-xs text-muted-foreground",
        )}
      >
        <span>{m.settings_spaces_name()}</span>
        <span className="hidden sm:block">{m.settings_nav_spaces()}</span>
        <span>{m.settings_members_role()}</span>
        <span className="hidden text-right sm:block">
          {m.settings_members_joined()}
        </span>
      </div>
      <ul>
        {shown.map((user) => (
          <li
            key={user.id}
            className="border-b border-hairline [contain-intrinsic-block-size:53px] [content-visibility:auto]"
          >
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => {
                setPicked(user)
                setOpen(true)
              }}
              className={cn(
                ROW,
                "h-13 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent",
                open && user.id === picked?.id && "bg-iris-muted",
              )}
            >
              <PersonCell user={user}>
                {resetIds.has(user.id) && (
                  <span className="shrink-0 rounded-[4px] bg-well px-1.5 py-px text-[11px] text-muted-foreground">
                    {m.settings_members_reset_pending()}
                  </span>
                )}
              </PersonCell>
              <span className="hidden text-xs text-muted-foreground sm:block">
                {user.role === "admin" ? (
                  m.settings_members_all_spaces()
                ) : (
                  <SpaceStack access={accessByUser.get(user.id) ?? []} />
                )}
              </span>
              <span
                className={cn(
                  "text-xs",
                  user.role === "admin"
                    ? "font-medium text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {user.role === "admin"
                  ? m.settings_members_role_admin()
                  : m.settings_members_role_member()}
              </span>
              <span className="hidden text-right text-xs text-muted-foreground tabular-nums sm:block">
                {joinedDate(user)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && (
        <div className="py-16 text-center">
          <p className="text-sm text-muted-foreground">
            {m.settings_spaces_no_match()}
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery("")
              setRole(null)
              setSpaceId(null)
            }}
            className="mt-2 text-[13px] font-medium text-iris hover:text-iris-strong"
          >
            {m.settings_members_clear()}
          </button>
        </div>
      )}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full overflow-y-auto bg-panel p-6 sm:max-w-105">
          {member && currentUser && (
            <MemberPanel
              key={member.id}
              user={member}
              spaces={spaces}
              currentUser={currentUser}
              lastAdmin={isLastAdmin(admins, member.id)}
              resetPending={resetIds.has(member.id)}
              ssoOnly={ssoOnly}
              onDeleted={() => setOpen(false)}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  )
}

/** "/" jumps to the search. */
function useSlashFocus() {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement
      if (target.closest("input, textarea, [role=dialog], [role=menu]")) return
      e.preventDefault()
      ref.current?.focus()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])
  return ref
}

/** A filter that reads as a chip once it is on. */
function FilterMenu<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T | null
  options: { value: T; label: string; icon?: LucideIcon }[]
  onChange: (value: T | null) => void
}) {
  const active = options.find((option) => option.value === value)
  return (
    <span
      className={cn(
        "inline-flex h-8 items-center rounded-md border text-[13px] transition-colors duration-150",
        active
          ? "border-transparent bg-iris-muted font-medium text-iris-strong shadow-row-active"
          : "border-border text-muted-foreground hover:text-foreground",
      )}
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className="flex h-full items-center gap-1.5 rounded-md px-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          }
        >
          {active?.icon && <active.icon aria-hidden className="size-3.5" />}
          {active ? active.label : label}
          {!active && <ChevronDown className="size-3.5 opacity-60" />}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-44">
          {options.map((option) => (
            <DropdownMenuItem
              key={option.value}
              onClick={() =>
                onChange(option.value === value ? null : option.value)
              }
              className="text-[13px]"
            >
              {option.icon && <option.icon aria-hidden />}
              {option.label}
              {option.value === value && <Check className="ml-auto size-3.5" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {active && (
        <button
          type="button"
          aria-label={m.settings_members_filter_clear({ filter: label })}
          onClick={() => onChange(null)}
          className="flex h-full items-center rounded-r-md pr-2 opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" />
        </button>
      )}
    </span>
  )
}

const ICONS_SHOWN = 4

/** A member's spaces as icons. The tooltip names them, with the permission. */
function SpaceStack({ access }: { access: SpaceAccess[] }) {
  if (access.length === 0) return m.settings_members_no_spaces()
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="inline-flex items-center gap-1 text-foreground/75" />
        }
      >
        {access.slice(0, ICONS_SHOWN).map(({ space }) => {
          const Icon = spaceIcon(space)
          return (
            <span
              key={space.id}
              className="flex size-6 items-center justify-center rounded-md border border-hairline bg-keycap-from"
            >
              <Icon aria-hidden className="size-3.5" strokeWidth={2} />
              <span className="sr-only">{sharedSpaceName(space)}</span>
            </span>
          )
        })}
        {access.length > ICONS_SHOWN && (
          <span className="pl-0.5 text-muted-foreground tabular-nums">
            +{access.length - ICONS_SHOWN}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent>
        <span className="grid gap-0.5">
          {access.map(({ space, permission }) => (
            <span key={space.id} className="flex justify-between gap-4">
              <span>{sharedSpaceName(space)}</span>
              <span className="opacity-70">
                {permission === "edit"
                  ? m.spaces_permission_edit()
                  : m.spaces_permission_view()}
              </span>
            </span>
          ))}
        </span>
      </TooltipContent>
    </Tooltip>
  )
}

// Mirrors the loaded layout: section header plus a few member rows.
function MembersSkeleton() {
  return (
    <div>
      <div className="mb-4 flex flex-col gap-1.5">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-3 w-24" />
      </div>
      <div>
        {[0, 1, 2].map((rowIndex) => (
          <div
            key={rowIndex}
            className={`flex items-center gap-3 py-2.5 ${
              rowIndex !== 0 ? "border-t border-border/60" : ""
            }`}
          >
            <Skeleton className="h-7 w-7 rounded-full" />
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3 w-44" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
