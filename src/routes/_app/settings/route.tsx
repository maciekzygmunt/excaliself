import {
  createFileRoute,
  Link,
  type LinkProps,
  Outlet,
  useLocation,
} from "@tanstack/react-router"
import { ChevronDown } from "lucide-react"
import { Fragment } from "react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useIsAdmin } from "@/features/account/use-is-admin"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { PageTitle, PHONE_PAGE_CLASS } from "../-components/PageTitle"

// The Settings area (spec §5.12) renders inside the persistent app shell.
// Bare /settings lands on the Account page via the index route.
export const Route = createFileRoute("/_app/settings")({
  component: SettingsLayout,
})

function SettingsLayout() {
  const isAdmin = useIsAdmin()
  return (
    <div className="h-full overflow-y-auto">
      <div
        className={cn(
          "mx-auto flex min-h-full w-full max-w-4xl flex-col px-6 py-8",
          PHONE_PAGE_CLASS,
        )}
      >
        <PageTitle className="pb-4 md:pb-5">{m.settings_title()}</PageTitle>
        <div className="flex flex-1 flex-col gap-6 md:flex-row md:items-start md:gap-10">
          <SettingsSubNav isAdmin={isAdmin} />
          <div className="min-w-0 flex-1">
            <Outlet />
          </div>
        </div>
      </div>
    </div>
  )
}

type Section = { to: LinkProps["to"]; label: () => string }

const ACCOUNT_SECTIONS: Section[] = [
  { to: "/settings", label: m.settings_nav_account },
  { to: "/settings/appearance", label: m.settings_appearance_title },
  { to: "/settings/import", label: m.settings_nav_import },
  { to: "/settings/mcp", label: m.settings_nav_assistants },
  { to: "/settings/labs", label: m.settings_nav_labs },
]

const INSTANCE_SECTIONS: Section[] = [
  { to: "/settings/members", label: m.settings_nav_members },
  { to: "/settings/spaces", label: m.settings_nav_spaces },
  { to: "/settings/invites", label: m.settings_nav_invites },
  { to: "/settings/instance", label: m.settings_nav_instance },
]

const GROUP_LABEL_CLASS =
  "px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground/60"

// Outline-style second-column sub-nav; on phones, one button that opens the
// same sections as a menu. Only admins get the Instance group.
function SettingsSubNav({ isAdmin }: { isAdmin: boolean }) {
  // The location moves with the click; matches wait for the section to load.
  const pathname = useLocation({ select: (location) => location.pathname })
  const isActive = ({ to }: Section) => to === pathname
  const groups = [
    { label: m.settings_nav_account, sections: ACCOUNT_SECTIONS },
    ...(isAdmin
      ? [{ label: m.settings_nav_instance, sections: INSTANCE_SECTIONS }]
      : []),
  ]
  const current = groups.flatMap((group) => group.sections).find(isActive)

  return (
    <nav aria-label={m.settings_nav_label()} className="shrink-0 md:w-36">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button className="h-11 w-full justify-between px-3 md:hidden" />
          }
        >
          {(current?.label ?? m.settings_nav_label)()}
          <ChevronDown aria-hidden className="opacity-60" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-(--anchor-width) md:hidden">
          {groups.map((group) => (
            <DropdownMenuGroup key={group.sections[0].to}>
              <DropdownMenuLabel className={cn(GROUP_LABEL_CLASS, "pt-2")}>
                {group.label()}
              </DropdownMenuLabel>
              {group.sections.map((section) => (
                <DropdownMenuItem
                  key={section.to}
                  render={
                    <Link to={section.to} activeOptions={{ exact: true }} />
                  }
                  className={cn(
                    "min-h-11",
                    isActive(section) &&
                      "bg-iris-muted font-medium text-iris-strong focus:bg-iris-muted focus:text-iris-strong focus-visible:inset-ring focus-visible:inset-ring-iris",
                  )}
                >
                  {section.label()}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="flex flex-col gap-1 max-md:hidden">
        {groups.map((group, index) => (
          <Fragment key={group.sections[0].to}>
            <div className={cn(GROUP_LABEL_CLASS, index > 0 && "pt-3")}>
              {group.label()}
            </div>
            {group.sections.map((section) => (
              <Link
                key={section.to}
                to={section.to}
                // Without exact, /settings also marks Account aria-current on sub-pages.
                activeOptions={{ exact: true }}
                className={cn(
                  "whitespace-nowrap rounded-md px-2 py-1 text-[13px] pointer-coarse:py-2.5 transition-colors",
                  isActive(section)
                    ? "bg-iris-muted font-medium text-iris-strong shadow-row-active"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {section.label()}
              </Link>
            ))}
          </Fragment>
        ))}
      </div>
    </nav>
  )
}
