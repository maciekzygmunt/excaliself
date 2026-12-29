---
title: Share and collaborate
description: Edit a drawing together in real time, with members or with guests who have no account.
---

Everyone in a drawing sees the cursors and edits of the others as they happen.
Follow mode lets you watch a collaborator's view.

## Private drawings

Open a drawing and use **Share** in the top-right corner. On a phone or in
a narrow window, open the main menu and click **Share**. A drawing has one share
link. Choose who can open it:

| Audience | Who can open the link |
|---|---|
| **Members of this instance** | Visitors must sign in first, and must be in [Team](/docs/team-space/). This is the default |
| **Anyone with the link** | No account needed. Guests pick a display name |

## Edit or view

**People with the link** sets what visitors can do:

- **Can edit**: visitors edit the drawing live. This is the default.
- **Can view**: visitors watch the drawing live. They see the cursors of others
  and can use follow mode, export, and save as image. They cannot change the
  drawing or add images.

The owner of a private drawing can always edit. If you change the setting while
people have the drawing open, it applies to them at once. Someone who is switched
to viewing with edits that did not reach the server yet sees a message that those
were not saved.

## Team drawings

Members of a [shared space](/docs/team-space/), such as Team, already have
access to its drawings. The Share dialog copies a link for them, and it can create a guest link for people outside
the instance. A guest link needs no account. Use **People with the link** to let
guests edit or only view.

Members who [can edit](/docs/team-space/#edit-or-view) the space can edit on
either kind of link. Members who can only view the space do not see **Share**.
A guest link set to **Can edit** lets them edit that drawing.

Stopping or regenerating a guest link sends only the guests away. Members stay
in the drawing.

## If the connection drops

You can keep drawing in a live drawing while you are disconnected. It shows
**Reconnecting…**, and **Not saved yet** when you have edits that did not reach
the server. Leave the tab open: Excaliself reconnects by itself, and then sends
your edits and gets those of the others.

These edits are only in the open tab. If you leave the drawing, reload the page
or close the tab before they are sent, you are asked to confirm first. If you
leave anyway, they are lost.

If you were signed out in the meantime, a message says so. The drawing becomes
read-only, and edits that were not sent are lost when you sign in again. Export
the drawing first to keep them. After you sign in, you return to the same drawing.

**Not saved** without **Reconnecting…** means that the server does not answer or
does not accept an edit, for example because the drawing is over a
[limit](#limits).

## Manage a link

- **Stop sharing** deletes the link.
- **Regenerate link** replaces the link. The old URL stops working.

A dead link looks the same in every case. It does not reveal whether the drawing
exists. The preview that a chat app shows for a link is also always the same. It
never contains the name or the content of the drawing.

## Limits

- A live drawing has 25 seats. The last one is kept for someone who can edit it
  without a link: the owner of a private drawing, or any member who can edit the
  space of a Team or other shared drawing. When a drawing is full, members can
  only look, and join by themselves once a seat is free. Edits that were not sent
  yet are sent then. Someone who opens a full drawing from a share link is asked
  to try again later. A self-hoster can change the number with
  [`LIVE_DRAWING_SEATS`](/docs/environment/#limits).
- An image can be up to 4 MB, and a drawing can store up to 20 MB of images.
  Other people see a placeholder for an image that is refused, and you see a
  message that says why. A self-hoster can change the image size with
  [`MAX_IMAGE_MB`](/docs/environment/#limits).
- One IP address can add up to 30 images a minute to a live drawing. A
  self-hoster can change this with
  [`IMAGE_UPLOADS_PER_MINUTE`](/docs/environment/#limits).
- A live drawing holds up to 50,000 elements (deleted ones count) and 20 MB of
  drawing data, not counting images. Past that, new content does not sync or
  save, and the drawing shows **Not saved**. Changes that do not make the drawing
  larger still sync.
- A connection that stops reading is closed when its unread data passes the
  size of the drawing plus 8 MB. The app reconnects by itself and loads the
  drawing again.
- Guests, and members who are not in Team, do not see the
  [Team library](/docs/team-library/).
- In a live drawing, only the drawing elements (shapes, text, arrows, and
  images) sync and save. Changes to the canvas background color or the grid do
  not reach others and are not saved: the drawing keeps the background and grid
  it had before it went live. Drawings in Team and other shared spaces are
  always live, so this applies to them all the time. A private drawing is live while it has a share link.
