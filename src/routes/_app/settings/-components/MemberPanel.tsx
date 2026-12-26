import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate, useRouter } from "@tanstack/react-router"
import { KeyRound, Trash2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { spaceIcon } from "@/components/space-icon"
import { sharedSpaceName } from "@/components/space-label"
import { TypeToConfirmDialog } from "@/components/type-to-confirm-dialog"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { SheetTitle } from "@/components/ui/sheet"
import { UserAvatar } from "@/components/user-avatar"
import { userDisplayName, userInitials } from "@/features/account/display-name"
import {
  type CurrentUser,
  currentUserQueryOptions,
} from "@/features/account/queries"
import type { OwnedContentCounts } from "@/features/admin/delete-user"
import { useSetRole } from "@/features/admin/mutations"
import {
  type AdminUser,
  userContentCountsQueryOptions,
  usersQueryOptions,
} from "@/features/admin/queries"
import type { Role } from "@/features/admin/roles"
import { deleteUser, setUserRole } from "@/features/admin/server"
import { pendingPasswordResetsQueryOptions } from "@/features/password-resets/queries"
import {
  createPasswordReset,
  revokePasswordReset,
} from "@/features/password-resets/server"
import { useSetSpaceMember } from "@/features/spaces/admin-mutations"
import type { AdminSpace } from "@/features/spaces/admin-queries"
import { describeContents } from "@/features/trash/destroy-copy"
import { copyText } from "@/hooks/use-copy"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"
import { Segmented } from "./Segmented"

/**
 * One member in the side panel of Members: role, access to each space, and
 * password reset and delete. Each change saves at once. Your own panel has no
 * reset or delete: those live in Settings → Account. With ssoOnly there are
 * no passwords to reset.
 */
export function MemberPanel({
  user,
  spaces,
  currentUser,
  lastAdmin,
  resetPending,
  ssoOnly,
  onDeleted,
}: {
  user: AdminUser
  spaces: AdminSpace[]
  currentUser: CurrentUser
  lastAdmin: boolean
  resetPending: boolean
  ssoOnly: boolean
  onDeleted: () => void
}) {
  const setRole = useSetRole()
  const setSpaceMember = useSetSpaceMember()
  const [confirmingSelfDemote, setConfirmingSelfDemote] = useState(false)
  const name = userDisplayName(user)
  const isSelf = user.id === currentUser.id
  const isAdmin = user.role === "admin"
  const permissionIn = (space: AdminSpace) =>
    space.members.find((member) => member.userId === user.id)?.permission

  const changeRole = (role: Role) => {
    // The switch stays on Admin: the cache only changes on confirm.
    if (isSelf) setConfirmingSelfDemote(true)
    else setRole(user.id, role)
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3.5 pr-8">
        <UserAvatar
          initials={userInitials(user)}
          image={user.image}
          className="size-11 text-sm"
        />
        <div className="min-w-0">
          <SheetTitle className="truncate text-[15px] font-semibold">
            {name}
          </SheetTitle>
          <p className="truncate text-[13px] text-muted-foreground">
            {user.email}
          </p>
        </div>
      </div>

      <div className="grid gap-3 text-[13px]">
        <div className="flex h-7 items-center justify-between gap-4 pointer-coarse:h-10">
          <span className="text-muted-foreground">
            {m.settings_members_role()}
          </span>
          <Segmented<Role>
            label={m.settings_members_role_label({ name })}
            value={user.role}
            options={[
              { value: "user", label: m.settings_members_role_member() },
              { value: "admin", label: m.settings_members_role_admin() },
            ]}
            disabled={lastAdmin}
            onChange={changeRole}
            className="min-w-42"
          />
        </div>
        {lastAdmin && (
          <p className="-mt-1.5 text-right text-xs text-muted-foreground">
            {m.settings_members_last_admin()}
          </p>
        )}
        <div className="flex h-7 items-center justify-between gap-4">
          <span className="text-muted-foreground">
            {m.settings_members_joined()}
          </span>
          <span className="text-foreground tabular-nums">
            {joinedDate(user)}
          </span>
        </div>
      </div>

      <section>
        <div className="mb-1.5 flex items-baseline justify-between gap-4">
          <h3 className="text-[13px] font-medium text-foreground">
            {m.settings_nav_spaces()}
          </h3>
          <span className="text-xs text-muted-foreground tabular-nums">
            {isAdmin
              ? m.settings_members_spaces_admin()
              : m.settings_members_spaces_count({
                  count: spaces.filter(permissionIn).length,
                  total: spaces.length,
                })}
          </span>
        </div>
        <ul>
          {spaces.map((space) => {
            const Icon = spaceIcon(space)
            const label = sharedSpaceName(space)
            const permission = isAdmin ? "edit" : permissionIn(space)
            return (
              <li
                key={space.id}
                className="flex h-10 items-center pointer-coarse:h-12 gap-2.5 border-t border-hairline"
              >
                <Icon
                  aria-hidden
                  className={cn(
                    "size-4 shrink-0 transition-colors",
                    permission ? "text-iris" : "text-muted-foreground/50",
                  )}
                  strokeWidth={2}
                />
                <span
                  title={label}
                  className={cn(
                    "min-w-0 flex-1 truncate text-[13px] transition-colors",
                    permission ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {label}
                </span>
                <Segmented
                  label={m.settings_members_access_label({ space: label })}
                  value={permission ?? "none"}
                  options={[
                    { value: "none", label: m.settings_members_access_none() },
                    { value: "view", label: m.settings_members_access_view() },
                    { value: "edit", label: m.settings_members_access_edit() },
                  ]}
                  disabled={isAdmin}
                  onChange={(next) =>
                    setSpaceMember.mutate({
                      data: {
                        spaceId: space.id,
                        userId: user.id,
                        permission: next === "none" ? null : next,
                      },
                    })
                  }
                  className="min-w-42"
                />
              </li>
            )
          })}
        </ul>
      </section>

      {!isSelf && (
        <MemberActions
          user={user}
          resetPending={resetPending}
          ssoOnly={ssoOnly}
          onDeleted={onDeleted}
        />
      )}

      <SelfDemoteDialog
        open={confirmingSelfDemote}
        onOpenChange={setConfirmingSelfDemote}
        currentUser={currentUser}
      />
    </div>
  )
}

export const joinedDate = (user: AdminUser) =>
  new Date(user.createdAt).toLocaleDateString(getLocale(), {
    dateStyle: "medium",
  })

// Password reset (issue #68) plus the tier-3 type-to-confirm delete (issue
// #66). Delete is pessimistic: the dialog stays open with an in-button
// pending state until the server answers, then the panel closes.
function MemberActions({
  user,
  resetPending,
  ssoOnly,
  onDeleted,
}: {
  user: AdminUser
  resetPending: boolean
  ssoOnly: boolean
  onDeleted: () => void
}) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const queryClient = useQueryClient()
  const displayName = userDisplayName(user)

  // Fetched only once the dialog is up — the danger copy must state what
  // will actually be destroyed, with fresh counts.
  const { data: counts, isError: countsFailed } = useQuery({
    ...userContentCountsQueryOptions(user.id),
    enabled: confirmOpen,
  })

  // The link is the only copy of the token the admin will ever see — it
  // goes straight to the clipboard (same mechanic as invites) and the
  // toast is the confirmation, so it must not fire if the copy failed;
  // regenerating replaces the link, so a failed copy costs nothing.
  const createResetLink = useMutation({
    mutationFn: () => createPasswordReset({ data: { userId: user.id } }),
    onSuccess: ({ token }) => {
      copyText(`${window.location.origin}/reset-password?token=${token}`).then(
        (ok) =>
          ok
            ? toast.success(m.settings_members_reset_copied())
            : toast.error(m.settings_members_reset_copy_failed()),
      )
    },
    onError: () => toast.error(m.settings_members_reset_create_failed()),
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: pendingPasswordResetsQueryOptions().queryKey,
      })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteUser({ data: user.id }),
    onSuccess: () => {
      onDeleted()
      queryClient.invalidateQueries({
        queryKey: usersQueryOptions().queryKey,
      })
      // The member count drives teamEnabled.
      queryClient.invalidateQueries({
        queryKey: currentUserQueryOptions().queryKey,
      })
    },
    onError: () =>
      toast.error(m.settings_members_delete_failed({ name: displayName })),
  })

  const revokeReset = useMutation({
    mutationFn: revokePasswordReset,
    onError: () => {
      // Without this a failed revoke would leave the link silently live.
      toast.error(m.settings_members_reset_revoke_failed())
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: pendingPasswordResetsQueryOptions().queryKey,
      })
    },
  })

  return (
    <div className="grid gap-3">
      {resetPending && (
        <p className="flex items-center justify-between gap-4 text-[13px] text-muted-foreground">
          {m.settings_members_reset_pending()}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            disabled={revokeReset.isPending}
            onClick={() => revokeReset.mutate({ data: { userId: user.id } })}
          >
            {m.settings_revoke()}
          </Button>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!ssoOnly && (
          <Button
            size="sm"
            className="text-xs"
            disabled={createResetLink.isPending}
            onClick={() => createResetLink.mutate()}
          >
            <KeyRound className="size-3.5" />
            {m.settings_members_reset_password()}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="text-xs text-destructive hover:text-destructive"
          onClick={() => setConfirmOpen(true)}
        >
          <Trash2 className="size-3.5" />
          {m.settings_members_delete()}
        </Button>
      </div>
      <TypeToConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={m.settings_members_delete_title({ name: displayName })}
        description={deleteDescription(displayName, counts, countsFailed)}
        challenge={user.email}
        confirmLabel={m.settings_members_delete()}
        pendingLabel={m.settings_deleting()}
        // No confirm until the copy can state real counts.
        confirmDisabled={!counts}
        onConfirm={() => deleteMutation.mutateAsync()}
      />
    </div>
  )
}

function deleteDescription(
  displayName: string,
  counts: OwnedContentCounts | undefined,
  countsFailed: boolean,
) {
  const name = displayName
  if (countsFailed) return m.settings_members_counts_failed({ name })
  if (!counts) return m.settings_members_confirm_loading({ name })
  const contents = describeContents(counts.drawings, counts.folders)
  const kept =
    counts.teamDrawings > 0 &&
    m.settings_members_kept_team({ count: counts.teamDrawings })
  const destroyed = contents
    ? m.settings_members_confirm_contents({ name, contents })
    : kept
      ? m.settings_members_confirm_empty_team({ name })
      : m.settings_members_confirm_empty({ name })
  return [destroyed, m.settings_cannot_undo(), kept].filter(Boolean).join(" ")
}

/**
 * Self-demotion confirm (issue #65). Unlike other rows' optimistic flips,
 * this one is pessimistic: the dialog stays open with an in-button pending
 * state until the server answers, then the admin-only chrome disappears —
 * the currentUser cache flips to member and the router re-runs its loaders
 * after landing on the Account page (the members page itself is admin-only).
 */
function SelfDemoteDialog({
  open,
  onOpenChange,
  currentUser,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentUser: CurrentUser
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const router = useRouter()
  const [pending, setPending] = useState(false)

  const confirm = async () => {
    setPending(true)
    try {
      await setUserRole({ data: { userId: currentUser.id, role: "user" } })
    } catch {
      // Stay open — the intent is still live for a retry or a cancel.
      toast.error(m.settings_members_role_change_failed())
      setPending(false)
      return
    }
    queryClient.setQueryData<CurrentUser>(
      currentUserQueryOptions().queryKey,
      (user) => (user ? { ...user, role: "user" } : user),
    )
    onOpenChange(false)
    await navigate({ to: "/settings" })
    await router.invalidate()
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {m.settings_members_demote_title()}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {m.settings_members_demote_description()}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>
            {m.settings_cancel()}
          </AlertDialogCancel>
          <Button variant="destructive" disabled={pending} onClick={confirm}>
            {pending
              ? m.settings_members_demoting()
              : m.settings_members_demote()}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
