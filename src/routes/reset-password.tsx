import { useForm } from "@tanstack/react-form"
import { useMutation } from "@tanstack/react-query"
import {
  createFileRoute,
  Link,
  useNavigate,
  useRouter,
} from "@tanstack/react-router"
import { useState } from "react"
import { AuthPage } from "@/components/auth-page"
import { FormTextField } from "@/components/form-text-field"
import { Button } from "@/components/ui/button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { isUnreachable, serverErrorMessage } from "@/features/auth/errors"
import { newPasswordFormSchema } from "@/features/auth/schema"
import {
  resetPasswordWithToken,
  validatePasswordReset,
} from "@/features/password-resets/server"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute("/reset-password")({
  validateSearch: (search: Record<string, unknown>) => ({
    token: (search.token as string) || "",
  }),
  loaderDeps: ({ search }) => ({ token: search.token }),
  // A dead link renders an explanation in place — never a silent redirect
  // to /login.
  loader: async ({ deps }) => {
    if (!deps.token) return { reset: null }
    return { reset: await validatePasswordReset({ data: deps.token }) }
  },
  component: ResetPasswordPage,
})

function ResetPasswordPage() {
  const { reset } = Route.useLoaderData()
  if (!reset) return <DeadResetPage />
  return <SetNewPasswordPage email={reset.email} />
}

function DeadResetPage() {
  return (
    <AuthPage
      title={m.auth_reset_dead_title()}
      subtitle={m.auth_reset_dead_subtitle()}
    >
      <Button
        render={<Link to="/login" />}
        nativeButton={false}
        variant="primary"
        size="lg"
        className="w-full"
      >
        {m.auth_go_to_sign_in()}
      </Button>
    </AuthPage>
  )
}

function SetNewPasswordPage({ email }: { email: string }) {
  const { token } = Route.useSearch()
  const navigate = useNavigate()
  const router = useRouter()
  const [error, setError] = useState<string>()

  // resetPasswordWithToken signs the user in on the same request (their
  // other sessions are revoked server-side), so success goes straight to
  // the app — no bounce through /login.
  const { mutateAsync: resetPassword } = useMutation({
    mutationFn: resetPasswordWithToken,
    // Offline, fail at once instead of waiting without a word.
    networkMode: "always",
    onSuccess: () => navigate({ to: "/" }),
    onError: (err) => {
      setError(serverErrorMessage(err, m.auth_reset_failed()))
      // Checking the link would fail too, and replace the form.
      if (isUnreachable(err)) return
      // The link may have died since the page loaded (revoked, regenerated,
      // or used in another tab) — revalidate so a dead link flips to the
      // explanation state instead of leaving a form that can never succeed.
      router.invalidate()
    },
  })

  const form = useForm({
    defaultValues: { password: "", confirmPassword: "" },
    validators: { onSubmit: newPasswordFormSchema },
    onSubmit: async ({ value }) => {
      // onError owns the failure UX (message + revalidation); swallow the
      // rejection so it doesn't escape the form's submit handler.
      await resetPassword({
        data: { token, password: value.password },
      }).catch(() => {})
    },
  })

  return (
    <AuthPage
      title={m.auth_reset_title()}
      subtitle={m.auth_reset_subtitle({ email })}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          setError(undefined)
          form.handleSubmit()
        }}
        className="space-y-4"
      >
        <FieldGroup>
          <form.Field
            name="password"
            children={(field) => (
              <FormTextField
                field={field}
                label={m.auth_new_password_label()}
                type="password"
                revealable
                autoComplete="new-password"
                required
              />
            )}
          />
          <form.Field
            name="confirmPassword"
            children={(field) => (
              <FormTextField
                field={field}
                label={m.auth_confirm_password_label()}
                type="password"
                revealable
                autoComplete="new-password"
                required
              />
            )}
          />
        </FieldGroup>
        <FieldError>{error}</FieldError>
        <form.Subscribe
          selector={(s) => [s.canSubmit, s.isSubmitting] as const}
        >
          {([canSubmit, isSubmitting]) => (
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="mt-2 w-full"
              disabled={!canSubmit}
            >
              {isSubmitting ? m.auth_reset_submitting() : m.auth_reset_submit()}
            </Button>
          )}
        </form.Subscribe>
      </form>
    </AuthPage>
  )
}
