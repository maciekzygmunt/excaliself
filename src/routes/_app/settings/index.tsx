import { ParaglideMessage } from "@inlang/paraglide-js-react"
import { useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { currentUserQueryOptions } from "@/features/account/queries"
import { signInOptionsQueryOptions } from "@/features/auth/queries"
import { useDelayedVisible } from "@/hooks/use-delayed-visible"
import { useDocumentTitle } from "@/lib/document-title"
import { m } from "@/paraglide/messages"
import { AppearanceSection } from "./-components/AppearanceSection"
import { DangerZoneSection } from "./-components/DangerZoneSection"
import { EmailSection } from "./-components/EmailSection"
import { Emphasis } from "./-components/Emphasis"
import { OfflineSection } from "./-components/OfflineSection"
import { PasswordSection } from "./-components/PasswordSection"
import { ProfileSection } from "./-components/ProfileSection"
import { SessionsSection } from "./-components/SessionsSection"

export const Route = createFileRoute("/_app/settings/")({
  component: AccountPage,
})

// The Account page (spec §5.12). The layout loader ensures the currentUser
// query, so navigation normally renders straight into content; the delayed
// skeleton (spec §4.3) covers cold loads without flashing on cache hits.
function AccountPage() {
  const { data: user, isPending } = useQuery(currentUserQueryOptions())
  useDocumentTitle(m.settings_title(), { chrome: true })
  const showSkeleton = useDelayedVisible(isPending)

  if (isPending) return showSkeleton ? <AccountSkeleton /> : null
  if (!user) return null

  return (
    <div className="flex flex-col gap-8 animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      <ProfileSection user={user} />
      <Separator />
      {user.hasPassword ? (
        <>
          <EmailSection user={user} />
          <Separator />
          <PasswordSection />
        </>
      ) : (
        <SsoSignInSection email={user.email} />
      )}
      <Separator />
      <SessionsSection />
      <Separator />
      <AppearanceSection />
      <Separator />
      <OfflineSection user={user} />
      <Separator />
      <DangerZoneSection user={user} />
    </div>
  )
}

// Members without a password can't re-authenticate for the email and
// password forms. An admin password link adds a password, unless SSO_ONLY.
function SsoSignInSection({ email }: { email: string }) {
  const { data } = useQuery(signInOptionsQueryOptions())
  return (
    <section>
      <h2 className="text-sm font-medium text-foreground">
        {m.settings_signin_title()}
      </h2>
      <p className="text-xs text-muted-foreground">
        <ParaglideMessage
          message={
            // Until the options load, only what is true either way.
            data?.ssoOnly === false
              ? m.settings_signin_sso
              : m.settings_signin_sso_only
          }
          inputs={{ email }}
          markup={{ em: Emphasis }}
        />
      </p>
    </section>
  )
}

// Mirrors the loaded layout: three section headers, each with its labeled
// fields (Profile has one, Email and Password two each).
function AccountSkeleton() {
  return (
    <div className="flex flex-col gap-8">
      {[1, 2, 2].map((fields, section) => (
        <div key={section}>
          <div className="mb-4 flex flex-col gap-1.5">
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-3 w-56" />
          </div>
          <div className="flex max-w-md flex-col gap-5">
            {Array.from({ length: fields }, (_, field) => (
              <div key={field} className="flex flex-col gap-2">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-9 w-full" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
