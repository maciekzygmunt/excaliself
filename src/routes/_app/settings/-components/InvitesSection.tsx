import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, Copy, Plus } from "lucide-react"
import { type FormEvent, useState } from "react"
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
import {
  MAX_INVITE_LABEL,
  MAX_INVITES,
  parseInviteLabels,
} from "@/features/invites/labels"
import { pendingInvitesQueryOptions } from "@/features/invites/queries"
import { createInvites, deleteInvite } from "@/features/invites/server"
import { adminSpacesQueryOptions } from "@/features/spaces/admin-queries"
import { type SpacePermission, TEAM_SPACE } from "@/features/spaces/space-ids"
import { useCopy } from "@/hooks/use-copy"
import { useDelayedVisible } from "@/hooks/use-delayed-visible"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"
import { PermissionSelect } from "./PermissionSelect"

const inviteUrl = (token: string) =>
  `${window.location.origin}/invite?token=${token}`

// Single-use links with a fixed 7-day expiry that always create a Member
// (issue #64). An admin can note who each is for, one line per link. All links
// made together join one space: Team by default, or another shared space, such
// as a client's, to edit there or only view. Copy doubles as resend: a pending
// link can be handed out again as long as it's unused.
export function InvitesSection() {
  const queryClient = useQueryClient()
  const invitesKey = pendingInvitesQueryOptions().queryKey
  const { data: invites = [], isPending } = useQuery(
    pendingInvitesQueryOptions(),
  )
  const { data: spaces = [] } = useQuery(adminSpacesQueryOptions())
  const [people, setPeople] = useState("")
  const [joins, setJoins] = useState(TEAM_SPACE)
  const [permission, setPermission] = useState<SpacePermission>("edit")
  const spaceLabels = Object.fromEntries(
    spaces.map((space) => [space.id, sharedSpaceName(space)]),
  )
  const labels = parseInviteLabels(people)
  const tooLong = labels.find((label) => label.length > MAX_INVITE_LABEL)
  const invalid =
    labels.length > MAX_INVITES
      ? m.settings_invites_too_many({ count: labels.length, max: MAX_INVITES })
      : tooLong
        ? m.settings_invites_too_long({ max: MAX_INVITE_LABEL, name: tooLong })
        : null

  // Links made from one pasted list share a createdAt.
  const lists = new Map<number, typeof invites>()
  for (const invite of invites) {
    const madeAt = invite.createdAt.getTime()
    lists.set(madeAt, [...(lists.get(madeAt) ?? []), invite])
  }

  const { copied, copy } = useCopy()
  // Keyed by token: rows render on the server too, where there is no window.
  const copyInviteLink = (token: string) => copy(inviteUrl(token), token)
  // Tabs, so a spreadsheet gets two columns.
  const copyList = (list: typeof invites, key: string) =>
    copy(
      list
        .map(({ label, token }) => `${label}\t${inviteUrl(token)}`)
        .join("\n"),
      key,
    )
  const create = useMutation({
    mutationFn: () =>
      createInvites({
        data: {
          people,
          spaceIds: joins === TEAM_SPACE ? null : [joins],
          permission,
        },
      }),
    onSuccess: (created) => {
      setPeople("")
      if (created.length === 1) copyInviteLink(created[0].token)
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: invitesKey })
    },
  })
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    create.mutate()
  }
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
      <h2 className="text-sm font-medium text-foreground">
        {m.settings_nav_invites()}
      </h2>
      <p className="text-xs text-muted-foreground">
        {m.settings_invites_description()}
      </p>

      <form onSubmit={onSubmit} className="mt-4 mb-6">
        <textarea
          value={people}
          onChange={(e) => setPeople(e.target.value)}
          readOnly={create.isPending}
          rows={2}
          spellCheck={false}
          placeholder={m.settings_invites_people()}
          aria-label={m.settings_invites_people()}
          aria-invalid={invalid !== null}
          aria-describedby="invites-hint"
          className="block max-h-60 min-h-9 pointer-coarse:min-h-10 w-full resize-none rounded-md border border-transparent bg-well px-3 py-2 text-base shadow-well outline-none [field-sizing:content] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[2px] focus-visible:ring-ring/30 aria-invalid:border-destructive md:text-sm"
        />
        <div
          id="invites-hint"
          aria-live="polite"
          className="text-xs wrap-anywhere text-muted-foreground"
        >
          {invalid || create.isError ? (
            <p className="mt-1.5 text-destructive">
              {invalid ?? m.settings_invites_failed()}
            </p>
          ) : (
            labels.length > 1 && (
              <p className="mt-1.5">{m.settings_invites_people_hint()}</p>
            )
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {spaces.length > 1 && (
            <Select
              value={joins}
              items={spaceLabels}
              onValueChange={(space) => space && setJoins(space)}
            >
              <SelectTrigger
                size="sm"
                aria-label={m.settings_invites_joins()}
                className="h-7 max-w-40 text-xs *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate"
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
            type="submit"
            variant="primary"
            size="sm"
            disabled={create.isPending || invalid !== null}
            className="ml-auto text-xs tabular-nums"
          >
            <Plus className="size-3.5" />
            {create.isPending
              ? m.settings_invites_generating()
              : labels.length > 1
                ? m.settings_invites_generate_count({ count: labels.length })
                : m.settings_invites_generate()}
          </Button>
        </div>
      </form>

      {/* Pending invites */}
      {[...lists].map(([madeAt, list]) => (
        <ul
          key={madeAt}
          className={cn(
            list.length > 1 && "not-first-of-type:mt-6 not-last-of-type:mb-6",
          )}
        >
          {list.length > 1 && (
            <li className="flex items-center justify-between gap-3 border-b border-border pb-2">
              <p className="text-xs text-muted-foreground tabular-nums">
                {m.settings_invites_list_count({ count: list.length })}
              </p>
              <Button
                size="sm"
                onClick={() => copyList(list, String(madeAt))}
                className="h-7 text-xs"
              >
                {copied === String(madeAt) ? (
                  <>
                    <Check className="size-3.5 animate-in text-iris duration-150 ease-out zoom-in-50 fade-in-0 motion-reduce:animate-none" />
                    {m.settings_copied()}
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" />
                    {m.settings_invites_copy_all()}
                  </>
                )}
              </Button>
            </li>
          )}
          {list.map((invite) => (
            <li
              key={invite.id}
              className="flex items-center justify-between gap-3 border-b border-hairline py-2.5"
            >
              <div className="min-w-0">
                <p
                  id={`invite-${invite.id}`}
                  className={cn(
                    "text-[13px] wrap-anywhere",
                    invite.label
                      ? "font-medium text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {invite.label ?? m.settings_invites_unnamed()}
                </p>
                <p className="text-xs wrap-anywhere text-muted-foreground">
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
                  aria-describedby={`invite-${invite.id}`}
                  onClick={() => copyInviteLink(invite.token)}
                  className="touch-target flex items-center gap-1 rounded px-1.5 py-1 text-xs text-muted-foreground transition-all hover:bg-muted hover:text-foreground"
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
                  aria-describedby={`invite-${invite.id}`}
                  onClick={() => revokeInviteMutation({ data: invite.id })}
                  className="touch-target rounded px-1.5 py-1 text-xs text-muted-foreground transition-all hover:bg-muted hover:text-destructive"
                >
                  {m.settings_revoke()}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ))}
      {invites.length === 0 && (
        <p className="py-6 text-center text-sm text-faint-foreground">
          {m.settings_invites_empty()}
        </p>
      )}
    </section>
  )
}

// Mirrors the loaded layout: the form, then a couple of pending-invite rows.
function InvitesSkeleton() {
  return (
    <div>
      <Skeleton className="h-4 w-16" />
      <Skeleton className="mt-1.5 h-3 w-64" />
      <Skeleton className="mt-4 h-9 w-full" />
      <Skeleton className="mt-2 mb-6 ml-auto h-8 w-28" />
      {[0, 1].map((rowIndex) => (
        <div
          key={rowIndex}
          className="flex flex-col gap-1.5 border-b border-hairline py-2.5"
        >
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="h-3 w-24" />
        </div>
      ))}
    </div>
  )
}
