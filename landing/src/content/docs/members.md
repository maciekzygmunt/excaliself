---
title: Members and invites
description: Invite people, set roles, reset passwords, and remove accounts.
---

The first visitor creates the admin account at `/setup`. After that, people join
with an invite link, or with [single sign-on](/docs/single-sign-on/) if you set
it up. Admins manage the instance under **Settings**, in
**Members**, **Invites**, and **Instance**.

## Invite someone

Open **Settings**, then **Invites**, and click **Generate link**. Each link is
single-use and expires after 7 days. Send it to the person. They create their
account from it, with a password or with
[single sign-on](/docs/single-sign-on/#invites-and-passwords) if you set it up.

A new member joins [Team](/docs/team-space/). If the instance has other shared
spaces, pick one next to **Generate link**: the new member then joins only that
space, and not Team. Use this for a client who must not see Team drawings.

Next to it, pick **Can edit** or **Can view** for that space. **Can view** suits
people who should only look, such as students. You can change it later in
**Settings**, then **Members** or **Spaces**. See
[Edit or view](/docs/team-space/#edit-or-view).

## Find a member

**Settings**, then **Members**, lists everyone with their spaces, their role, and
the date they joined. Search by name or email, or press <kbd>/</kbd> to go to the
search. **Role** and **Space** filter the list. **Role** can also show who has a
password reset link they have not used.

Click a member to open them in a side panel. There you change their role and
their access, reset their password, or delete them.

## Set access to spaces

In the member's side panel, pick **None**, **View**, or **Edit** for each shared
space. Each change saves at once. Admins can edit every space, so theirs is
fixed. To change many members of one space together, use
[**Spaces**](/docs/team-space/#manage-shared-spaces).

## Roles

A member is either an admin or a member. Change the role in the member's side
panel in **Settings**, then **Members**. The last admin cannot be demoted.

## Reset a password

In **Settings**, then **Members**, open the member and click **Reset password**.
This copies a reset link: send it to them. The link is single-use and is valid
for 24 hours. Until they use it, you can **Revoke** it there. The new password
must have 8 to 128 characters. After 10 failed attempts in one minute, an IP
address must wait for a minute.

With [`SSO_ONLY`](/docs/single-sign-on/#turn-off-passwords) there are no
passwords, so there are no reset links.

If no admin can sign in, see [Recover admin access](/docs/admin-recovery/).

## Delete a member

Open the member in **Settings**, then **Members**, and click **Delete user**.
Deleting a member permanently deletes their account and their private drawings
and folders. This cannot be undone. Their drawings in Team and other shared spaces stay, and their
[access tokens and connected apps](/docs/mcp/#access) stop working. If they
can sign in with [single sign-on](/docs/single-sign-on/#who-gets-in), remove
them in your provider too, or they can come back.

## Your own account

Under **Settings**, then **Account**, you can see the devices signed in to your
account and sign out the others. A device you sign out also leaves any drawing
it has open, so it stops seeing and making live edits. A share link that lets
anyone in still works for it, as for anyone with the link. You can also delete
your account there. The only admin of an instance must promote another member
first.

**Settings**, then **Appearance**, sets the theme for this browser: **Light**
(the default), **Dark**, or **System**, which follows your device's light or
dark setting and switches along with it. The drawing canvas follows the theme
unless you pin it to Light or Dark there. Sign-in pages and share links stay
light.

**Language**, on the same page, sets the language of Excaliself for
this browser: English, Français, Deutsch, Español, Polski, or 简体中文. It
applies to the whole app, the drawing canvas, and the sign-in pages. The page
reloads when you pick one. Until you pick one, Excaliself uses your browser's
language if it is on that list, also in a regional form (French (Canada) gets
Français), and English if not. Guests on a share link get their browser's
language the same way. Error messages from the server use the same language.
A few rare sign-in errors stay in English.

## Instance stats

**Settings**, then **Instance**, shows an overview of the instance, including the
storage it uses.
