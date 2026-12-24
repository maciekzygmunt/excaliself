import type { ReactNode } from "react"
import { UserAvatar } from "@/components/user-avatar"
import { userDisplayName, userInitials } from "@/features/account/display-name"
import type { AdminUser } from "@/features/admin/queries"

/** Whether a member's name or email contains the search text. */
export function matchesPerson(user: AdminUser, query: string) {
  const needle = query.trim().toLowerCase()
  return `${user.name} ${user.email}`.toLowerCase().includes(needle)
}

/** Avatar, name and email, with `children` beside the name. */
export function PersonCell({
  user,
  children,
}: {
  user: AdminUser
  children?: ReactNode
}) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <UserAvatar
        initials={userInitials(user)}
        image={user.image}
        className="size-7"
      />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[13px] font-medium text-foreground">
            {userDisplayName(user)}
          </span>
          {children}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {user.email}
        </span>
      </span>
    </span>
  )
}
