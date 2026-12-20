---
title: Single sign-on (SSO) for Excalidraw
description: Add SSO to self-hosted Excalidraw. Members sign in with Google Workspace, Microsoft Entra ID, or your own OIDC provider.
---

Members can sign in with Google Workspace, Microsoft Entra ID, or one OIDC
provider (Okta, Authentik, Keycloak, Zitadel, Pocket ID and others). Each
provider you configure adds a **Continue with …** button on the sign-in page
and on invite links.
Email and password sign-in and invites keep working, unless you
[turn off passwords](#turn-off-passwords).

## Who gets in

- **Existing members** sign in with any provider whose email matches their
  account. The first SSO sign-in links it, removes the account's password
  and any other SSO link, signs out its other sessions, and revokes its
  [access tokens and connected apps](/docs/mcp/#access): nobody verified the
  email behind those.
  An admin can give the password back with a
  [reset link](/docs/members/#reset-a-password). A first sign-in with a
  second provider does the same to the first provider's link.
- **New people** join without an invite only if their email domain is in
  `SSO_ALLOWED_DOMAINS`: their first sign-in makes the account. Everyone else
  needs an [invite link](/docs/members/#invite-someone), which they can
  [accept with SSO](#invites-and-passwords). The one exception is the
  [first admin with `SSO_ONLY`](#turn-off-passwords).

Each provider limits who can claim a domain:

- **Google:** only Workspace accounts of that domain. A personal Google
  account that uses a work address does not count.
- **Microsoft:** only accounts in the one tenant you set.
- **OIDC:** every account your provider signs in. Limit access to the
  application in your provider. The provider must send
  `email_verified: true`, or existing members cannot link their accounts.

Deleting a member does not stop them from signing in again with SSO: an
allowed domain recreates the account. Remove them in your provider too.

## Profile photos

A member who signs in with SSO shows their provider's profile photo: in the
sidebar, the member list, on Team drawings they made, and on the canvas and
live badges when they are in a drawing. Guests on a share link see it too.
Each sign-in refreshes the photo, but not the name or email: those stay as the
member set them in the app. Members without a photo show their initials.

Google and OIDC photos load from the provider's own URL, so each viewer's
browser asks the provider for the image. Microsoft sends the photo itself, and
the app stores it.

## Set it up

1. Set `BASE_URL` to the public URL.
2. Register this redirect URI with the provider:
   `<BASE_URL>/api/auth/callback/<id>`, where `<id>` is `google`,
   `microsoft`, or `oidc`.
3. Set the provider's variables below, then restart the app.

Set all the variables of a provider, or none: the app does not start with
some of them missing. PR previews ignore these settings.

| Variable | Description |
|---|---|
| `SSO_ALLOWED_DOMAINS` | Comma-separated email domains whose people join on their first sign-in, e.g. `acme.com,acme.de` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth client of type **Web application** from Google Cloud Console (**APIs & Services → Credentials**) |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID` | App registration in Microsoft Entra admin center, with a **Web** redirect URI. The tenant ID is the **Directory (tenant) ID**. `common`, `organizations` and `consumers` are refused. The app asks for `openid`, `profile`, `email` and `User.Read` (for the profile photo), not `offline_access` |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Confidential client in your provider. The issuer is the URL that serves `/.well-known/openid-configuration` |
| `OIDC_NAME` | Button label, e.g. `Okta` (default `SSO`) |
| `SSO_ONLY` | `true` turns off email and password sign-in. See [Turn off passwords](#turn-off-passwords) |

## Turn off passwords

Set `SSO_ONLY=true` and restart the app to make SSO the only way to sign in.
The app does not start if no provider is set.

- The sign-in page, invite page and share links show only the
  **Continue with …** buttons. The server refuses passwords too.
- Existing members sign in with SSO if its email matches their account, as
  described in [Who gets in](#who-gets-in). Before you turn it on, sign in with
  SSO as an admin once, to check that it works. If an OIDC provider does not
  send `email_verified: true`, members who have not used SSO yet cannot sign
  in at all.
- A new member opens the [invite link](/docs/members/#invite-someone) and
  continues with SSO, as described in
  [Invites and passwords](#invites-and-passwords).
- Password reset links stop working, and admins cannot make new ones.
- On a new instance, the first person to sign in becomes the admin, whatever
  their email domain. Sign in right after you deploy it.

Members who are already signed in stay signed in, also those who used a
password, and their [access tokens and connected apps](/docs/mcp/#access) keep
working. To make everyone sign in again, run `DELETE FROM sessions;` in a
[database shell](/docs/admin-recovery/#open-a-database-shell).

If the provider breaks and nobody can sign in, remove `SSO_ONLY` and restart.
Passwords work again for members who have not used SSO yet. The first SSO
sign-in removes a member's password, so other admins need a
[reset link from the database](/docs/admin-recovery/#reset-the-sole-admins-own-password).

## Publish the Google app

In **Testing** status, only the test users you list can sign in. To let your
whole domain in, publish the app (**In production**). An app with only the
basic scopes (`openid`, `email`, `profile`) needs no Google verification
review, but Google first needs these on the **Branding** page:

- a home page link
- a privacy policy link
- an authorized domain

## Invites and passwords

The invite page shows the **Continue with …** buttons above the password form,
or alone with [`SSO_ONLY`](#turn-off-passwords).
An invited person who continues with SSO gets an account without a password.
The link works for any email the provider signs in, also outside
`SSO_ALLOWED_DOMAINS`. With Google, that includes personal accounts.

An invited person who makes a password account instead can later use
**Continue with Google** (or another provider) with the same email. This links
the account and removes its password, as for any existing member.

A member who only uses SSO has no password, so they cannot change their email
or password under **Settings**, then **Account**. Without `SSO_ONLY`, an admin
can give them a password with a [reset link](/docs/members/#reset-a-password).
