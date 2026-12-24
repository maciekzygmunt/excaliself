import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, Copy, Plus } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { sharedSpaceName } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { pendingInvitesQueryOptions } from "@/features/invites/queries"
import { createInvite, deleteInvite } from "@/features/invites/server"
import { adminSpacesQueryOptions } from "@/features/spaces/admin-queries"
import { type SpacePermission, TEAM_SPACE } from "@/features/spaces/space-ids"
import { useCopy } from "@/hooks/use-copy"
import { useDelayedVisible } from "@/hooks/use-delayed-visible"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"
import { PermissionSelect } from "./PermissionSelect"

// Anonymous single-use links with a fixed 7-day expiry that always create a
// Member (issue #64). Each names the space the new member joins: Team by
// default, or another shared space, such as a client's, and whether they can
// edit there or only view. Copy doubles as resend — a pending link can be handed out again as long as it's unused.
export function InvitesSection() {
  const queryClient = useQueryClient()
  const invitesKey = pendingInvitesQueryOptions().queryKey
  const { data: invites, isPending } = useQuery(pendingInvitesQueryOptions())
  const { data: spaces = [] } = useQuery(adminSpacesQueryOptions())
  const [joins, setJoins] = useState(TEAM_SPACE)
  const [permission, setPermission] = useState<SpacePermission>("edit")
  const spaceLabels = Object.fromEntries(
    spaces.map((space) => [space.id, sharedSpaceName(space)]),
  )
  const { copied, copy } = useCopy()
  // Keyed by token: rows render on the server too, where there is no window.
  const copyInviteLink = (token: string) =>
    copy(`${window.location.origin}/invite?token=${token}`, token)
  const {
    mutate: createInviteMutation,
    isPending: isCreatingInvite,
    error: createInviteError,
  } = useMutation({
    mutationFn: () =>
      createInvite({
        data: {
          spaceIds: joins === TEAM_SPACE ? null : [joins],
          permission,
        },
      }),
    onSuccess: (data) => {
      copyInviteLink(data.token)
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: invitesKey })
    },
  })
  const { mutate: revokeInviteMutation } = useMutation({
    mutationFn: deleteInvite,
    onError: (_error, variables) =>
      toast.error(m.settings_invites_revoke_failed(), {
        action: {
          label: m.guest_try_again(),
          onClick: () => revokeInviteMutation(variables),
        },
      }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: invitesKey })
    },
  })

  const showSkeleton = useDelayedVisible(isPending)
  if (isPending) return showSkeleton ? <InvitesSkeleton /> : null

  return (
    <section className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      {/* Section header */}
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-foreground">
            {m.settings_nav_invites()}
          </h2>
          <p className="text-xs text-muted-foreground">
            {m.settings_invites_description()}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {spaces.length > 1 && (
            <Select
              value={joins}
              items={spaceLabels}
              onValueChange={(space) => space && setJoins(space)}
            >
              <SelectTrigger
                size="sm"
                aria-label={m.settings_invites_joins()}
                className="h-7 max-w-40 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {spaces.map((space) => (
                  <SelectItem key={space.id} value={space.id}>
                    {spaceLabels[space.id]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <PermissionSelect
            label={m.settings_invites_permission()}
            value={permission}
            onChange={setPermission}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => createInviteMutation()}
            disabled={isCreatingInvite}
            className="h-7 shrink-0 gap-1 px-2.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            {isCreatingInvite
              ? m.settings_invites_generating()
              : m.settings_invites_generate()}
          </Button>
        </div>
      </div>

      {createInviteError?.message && (
        <p className="mb-3 text-sm text-destructive">
          {createInviteError?.message}
        </p>
      )}

      {/* Pending invites list */}
      <div>
        {invites?.map((invite, index) => (
          <div
            key={invite.id}
            className={`group flex items-center justify-between gap-3 py-2.5 ${
              index !== 0 ? "border-t border-border/60" : ""
            }`}
          >
            <div className="min-w-0">
              <p className="truncate font-mono text-xs text-muted-foreground">
                {invite.token.slice(0, 20)}...
              </p>
              <p className="text-[11px] text-muted-foreground/60">
                {m.settings_invites_expires({
                  date: new Date(invite.expiresAt).toLocaleDateString(
                    getLocale(),
                  ),
                })}
                {invite.spaceIds &&
                  ` · ${m.settings_invites_joins_space({
                    space: invite.spaceIds
                      .map((id) => spaceLabels[id])
                      .filter(Boolean)
                      .join(", "),
                  })}`}
                {invite.permission === "view" &&
                  ` · ${m.spaces_permission_view()}`}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => copyInviteLink(invite.token)}
                className="flex items-center gap-1 rounded px-1.5 py-1 text-xs text-muted-foreground transition-all hover:bg-muted hover:text-foreground"
              >
                {copied === invite.token ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-iris animate-in zoom-in-50 fade-in-0 duration-150 ease-out motion-reduce:animate-none" />
                    {m.settings_copied()}
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    {m.settings_copy()}
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => revokeInviteMutation({ data: invite.id })}
                className="rounded px-1.5 py-1 text-xs text-muted-foreground transition-all hover:bg-muted hover:text-destructive"
              >
                {m.settings_revoke()}
              </button>
            </div>
          </div>
        ))}
        {invites && invites.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground/60">
            {m.settings_invites_empty()}
          </p>
        )}
      </div>
    </section>
  )
}

// Mirrors the loaded layout: header row with the generate action, then a
// couple of pending-invite rows.
function InvitesSkeleton() {
  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-3 w-64" />
        </div>
        <Skeleton className="h-7 w-28" />
      </div>
      <div>
        {[0, 1].map((rowIndex) => (
          <div
            key={rowIndex}
            className={`flex flex-col gap-1.5 py-2.5 ${
              rowIndex !== 0 ? "border-t border-border/60" : ""
            }`}
          >
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>
    </div>
  )
}
