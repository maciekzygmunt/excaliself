---
title: Team and shared spaces
description: A Team space for the whole instance, more shared spaces for smaller groups, and a private space for each member.
---

Every drawing and folder lives in one space:

- **Private** is yours. Only you see it.
- **Team** is for the whole instance. Every member of Team sees every Team
  drawing and folder, with no sharing step. New members join Team.
- **Other shared spaces** work like Team, but only for the members an admin
  adds. Use one for a client, a class, or a project that not everyone should
  see.

In a shared space, each member [can edit or only view](#edit-or-view).

If you belong to one shared space, use the switch in the sidebar to go
between **Private** and that space. Team appears once the instance has a
second member or Team holds something.

If you belong to several shared spaces, their icons appear down the left
edge of the sidebar. The lock at the top opens **Private**. Hover over an
icon to see the space name, or select it to show its drawings. The name
of the current space appears at the top of the sidebar.

## Manage shared spaces

Admins manage spaces in **Settings**, then **Spaces**. **New space** opens a
dialog, and so does a click on a space:

- Give the space a **name** and pick an **icon**. The icon shows in the
  sidebar and in the move dialog.
- **Members** lists who is in the space. **Everyone** lists all members of the
  instance, so you can **Add** more. Next to each one, pick **Can edit**, **Can
  view**, or **Remove from space**.
- **Change all** does the same for everyone in the list at once. Search first to
  change only the members who match.
- **Changed** lists what you changed and lets you undo it for each member.
  Nothing applies until you click **Save**.
- Admins are in every space, so the lists leave them out. They get every new
  space at once. A member who stops being an admin keeps only the spaces they
  were added to.
- You can rename Team and change its icon, but you cannot delete it.
- **Delete space**, in the **⋯** menu, deletes the space. Only an empty space can be deleted:
  move or delete its drawings and folders first, and empty them from the
  trash.

To change one member's access to several spaces, open them in
[**Members**](/docs/members/#set-access-to-spaces).

A member who is taken out of a space loses its drawings at once, also in a
drawing they have open. Their own drawings in the space stay in it.

An [invite](/docs/members/#invite-someone) can name the space the new member
joins in place of Team, and whether they can edit there.

## Edit or view

An admin picks what each member can do in each shared space:

- **Can edit** is the default. The member can change, create, move, share, and
  delete everything in the space.
- **Can view** is for people who should only look, such as students in a class.
  The member sees every drawing and folder in the space, live. They can
  comment, star, export, and follow others. They cannot change anything else,
  and they do not see the space's trash or its guest links.
  An open drawing shows a **View only** label. Hover over it or tap it to see
  why.

The setting is for the whole space, not for one folder or drawing. A member can
edit in one space and only view in another. Admins can always edit.

A change applies at once, also in a drawing the member has open. To let a member
who can only view edit one drawing, send them a
[guest link](/docs/sharing/#team-drawings) that is set to **Can edit**.

When a member who can only view makes a new drawing, it goes to their private
space.

## Move work to a shared space

Use **Move to Team** on a private drawing or folder in the sidebar, or in the
**⋯** menu of a private drawing card. If you are in more than one shared space,
the item is **Move to space**, and you pick the space. All members of that
space can then see it. A folder moves with everything in it. You can move items
only to a space where you can edit.

You cannot move an item back to Private.

## Move work between shared spaces

If you can edit in two shared spaces, you can move a drawing or folder from one
to the other. Admins are in every space, so they can move anything. Pick the
other space in the move dialog, then confirm: everyone in the new space can then
see the item, and members of the old space who are not in the new one
lose it at once, also in a drawing they have open. A folder moves with
everything in it, including what is in its trash.

The drawing keeps its address, comments, images and guest link. If someone
moved the item to another space while your dialog was open, the move fails and
nothing moves; open the dialog again.

An [AI client](/docs/mcp/) can move drawings and folders between shared spaces
too, by the same rule, after you confirm the move.

## Editing in a shared space

Drawings in a shared space are always live. Members who open the same drawing
see each other's cursors and edits, and a badge shows who is in each drawing
right now. Each open shared drawing uses a WebSocket, so your
[reverse proxy](/docs/docker-compose/#reverse-proxy) must pass them through.
Because they are live, changes to a shared drawing's background color or grid
do not sync or save. See [Limits](/docs/sharing/#limits).

To bring in someone without an account, create a guest link. See
[Share and collaborate](/docs/sharing/#team-drawings).

## When a member leaves

A shared item stays when its creator is deleted. It then shows "Former member"
as its creator. The member's private items are deleted with the account. See
[Members and invites](/docs/members/#delete-a-member).
