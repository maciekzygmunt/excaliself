import { m } from "@/paraglide/messages"

/** A Better Auth error: the client's `error`, or an `APIError` on the server. */
export type AuthError = { code?: string; message?: string; status?: number }

// The Better Auth 1.7 codes (BASE_ERROR_CODES and the session middleware's
// UNAUTHORIZED) that our forms can get back.
const MESSAGES: Record<string, () => string> = {
  INVALID_EMAIL_OR_PASSWORD: m.auth_error_wrong_credentials,
  INVALID_PASSWORD: m.settings_password_incorrect,
  INVALID_EMAIL: m.auth_email_invalid,
  USER_ALREADY_EXISTS: m.auth_error_user_exists,
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: m.auth_error_user_exists,
  PASSWORD_TOO_SHORT: m.auth_error_password_too_short,
  PASSWORD_TOO_LONG: m.auth_error_password_too_long,
  CREDENTIAL_ACCOUNT_NOT_FOUND: m.auth_error_no_password,
  SESSION_EXPIRED: m.auth_error_session_expired,
  // A settings form sent after the session ended.
  UNAUTHORIZED: m.auth_error_session_expired,
  INVALID_TOKEN: m.auth_error_invalid_token,
  TOKEN_EXPIRED: m.auth_error_invalid_token,
  // Buttons show only configured providers, so Better Auth has not been able
  // to load this one's settings yet. It tries again on each sign-in.
  PROVIDER_NOT_FOUND: m.auth_sso_unreachable,
  SERVER_UNREACHABLE: m.auth_error_unreachable,
}

/**
 * For `.catch` on an authClient call, which rejects when no answer came. It
 * returns every other error.
 */
export const serverUnreachable = () => ({
  error: { code: "SERVER_UNREACHABLE" } satisfies AuthError,
})

/** Whether a server function rejected because no answer came. */
export const isUnreachable = (error: unknown) => error instanceof TypeError

/** What a failed server function says next to its form. */
export function serverErrorMessage(error: unknown, fallback: string): string {
  if (isUnreachable(error)) return m.auth_error_unreachable()
  return (error instanceof Error && error.message) || fallback
}

/**
 * The error in the user's language. An unknown code keeps Better Auth's
 * English message; no message at all gives `fallback`.
 */
export function authErrorMessage(error: AuthError, fallback: string): string {
  if (error.code && Object.hasOwn(MESSAGES, error.code))
    return MESSAGES[error.code]()
  // Better Auth's rate limiter answers 429 without a code.
  if (error.status === 429) return m.auth_error_rate_limited()
  // A proxy's answer while the app behind it is down.
  if (error.status && error.status >= 502 && error.status <= 504)
    return m.auth_error_unreachable()
  return error.message || fallback
}

// The ?error= codes we explain; others get the generic line.
const SSO_REDIRECT_ERRORS: Record<string, () => string> = {
  signup_not_allowed: m.auth_login_sso_no_account,
  account_not_linked: m.auth_login_sso_not_linked,
  // The return link was used before, or took too long.
  state_mismatch: m.auth_login_sso_link_expired,
  oauth_provider_not_found: m.auth_sso_unreachable,
}

/** The ?error= code Better Auth adds to the page a failed SSO sign-in ends on. */
export function ssoRedirectErrorMessage(code: string, ssoOnly: boolean) {
  // No password to fall back on.
  if (ssoOnly && code === "account_not_linked")
    return m.auth_login_sso_only_not_linked()
  return Object.hasOwn(SSO_REDIRECT_ERRORS, code)
    ? SSO_REDIRECT_ERRORS[code]()
    : m.auth_login_failed()
}
