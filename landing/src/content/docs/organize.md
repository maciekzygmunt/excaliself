---
title: Organize and find
description: Folders, stars, copies, failed saves, offline drawings, selecting many drawings, search, the command palette, export, and the trash.
---

## Folders and stars

Nest folders and drag drawings between them in the sidebar. Starred drawings
appear in the sidebar. **Home** shows your recent drawings, ordered by when they
were last edited. **All drawings** shows them all. Drawing and folder names
can be up to 1,000 characters.

Click a folder in the sidebar to open its page. Point to it and click the arrow
to show or hide what is in it without leaving the page. On a touch screen, the
arrow is always there.

When you open a drawing or a folder page, from anywhere, the sidebar opens the
folders around it and scrolls to it if it is out of view. You can close those
folders or scroll away again.

A folder page shows the folders inside it, then its drawings. The number on a
folder counts the drawings in it and in all folders below it. The path at the
top leads back up to each parent folder and to the space. **New folder** and
**New drawing** create inside the open folder.

On a phone, **New drawing** floats at the bottom right of each page, next to
**Search** on pages without a search field. On **Trash** and **Settings** it is
a **+**. Both hide while you scroll down and come back when you scroll up.
**New folder** is at the top right of a folder page. In a folder or space that
you can only view, both create buttons are missing.

Each drawing card has a **⋯** menu, like each row in the sidebar. Use it to
**Star** or **Unstar**, **Rename**, **Duplicate**, **Export .excalidraw**,
move it to another space, or **Move to trash**. The move item names the space,
such as **Move to Team**, or reads **Move to space** when you can pick from
more than one.

**Duplicate** makes a copy of the drawing, with its images, in the same folder
and space. The copy is named like the drawing, with " (copy)" at the end. It
has no stars and no share link.

## Pick up where you left off

When you reopen a drawing, Excaliself restores your last canvas position and
zoom, even if you only panned or zoomed. Each browser remembers its own view,
also on shared drawings and share links.

## On a phone

The top of the canvas shows the drawing's name, and under it whether your edits
are saved. Tap the name to rename the drawing. The arrow next to it takes you
back.

**Comments**, **Share** and the library are in the main menu. A number on the
menu button counts the threads with unread comments. After you use a pen,
**Turn off pen mode** is in the menu too, so you can draw with a finger again.

## If a save fails

Your edits save as you draw. If a save of a Private drawing fails, the drawing
shows **Not saved**, and Excaliself tries again every 10 seconds while the
drawing stays open.

A drawing in Team or another shared space, or with a share link, sends each edit
to the server at once. While it can't, it shows **Not saved yet**, and sends the
edits when the
[connection is back](/docs/sharing/#if-the-connection-drops).

In both cases, if you leave the drawing, reload the page or close the tab before
your edits are saved, you are asked to confirm first.

## Offline drawings

Offline drawings are in beta and off by default. To turn them on, open
**Settings**, then **Labs**, and choose **Turn on** under **Offline drawings**. The
setting applies to this browser only.

When they are on, each Private drawing you open is also kept in this browser.
When your instance can't be reached, opening Excaliself shows **Offline
drawings** instead. There you can open the drawings this browser keeps, and make new
ones. You can also choose **Offline drawings** from your account menu.

Edits made offline stay in this browser, also after a reload or a browser
restart. If a save fails while you draw online, the drawing shows **Saved on
this device · waiting to sync**, or **On this device** on a phone. Excaliself sends the edits when the instance
can be reached again, while Excaliself is open. A drawing open on the
**Offline drawings** page is sent when you close it or choose **Back to
Excaliself**. Sign in again if your session has ended. Drawings made offline
go to your Private space.

If the drawing changed somewhere else while you were offline, Excaliself does
not overwrite it. It saves your version as a new drawing with " (offline
copy)" at the end of its name. This also happens if the drawing was moved to
Team, shared, or moved to the trash.

To turn offline drawings off, choose **Turn off** in the same place. This
sends the edits that wait in this browser, and then deletes the offline
copies. If the edits can't be sent, or a private drawing is open in another
tab, offline drawings stay on. Turning it off handles the account that is
signed in. Offline copies of another account in the same browser stay there,
and sync when that account turns offline drawings on again.

Offline drawings need HTTPS or `localhost`. Team drawings and drawings with a
share link are not kept offline. Clearing this site's data in the browser
deletes the offline copies, also edits that are not sent yet. Signing out
hides them until you sign in again in the same browser.

## Select many drawings

On **Home**, **All drawings**, and folder pages, point to a drawing and click
the box in its top-left corner. On a touch screen, the box is always there.
When one drawing is selected, a click on any card selects it instead of
opening it. Shift-click selects every drawing between two cards, and
**Select all** selects every drawing on the page. Press
<kbd>Esc</kbd> to clear the selection.

The bar under the grid can do these actions on all selected drawings:

- **Star** or **Unstar**.
- **Move to folder**: a folder in the same space. This action is only there
  when all selected drawings are in one space.
- **Move to Team** (or the name of another space, or **Move to space**):
  private drawings move to a shared space, and drawings in a shared space move
  to another shared space you are in. They go to the top of that space. This
  action is only there when all selected drawings are in one space. See
  [shared spaces](/docs/team-space/#move-work-between-shared-spaces).
- **Export**: one drawing downloads as an `.excalidraw` file. Two or more
  download as a `.zip` of `.excalidraw` files. Images are in the files.
- **Move to trash**, with one **Undo** for all of them.

If one drawing can't change, none of them change.

## Search

Search finds drawings by title and by the text inside them. It is in the toolbar
on **All drawings** and on folder pages, and in the command palette. In a
drawing with a lot of text, search reads only the first 10,000 characters.

Your browser's own find (<kbd>⌘F</kbd> or <kbd>Ctrl F</kbd>) sees only the cards
near the part of a long list on your screen. Use this search to find the rest.

On **All drawings**, **Folder** next to the search shows the drawings of one
folder, or the **Unfiled** ones, which are in no folder. Type to find a folder.
Add a parent's name, such as "platform archive", when several folders have the
same name.

On **All drawings** and folder pages, your search, folder filter and sort order
are still there when you open a drawing and go back. They are part of the page's
address, so a bookmark keeps them too. Opening the page from the sidebar starts
without them.

## Command palette

Press <kbd>⌘K</kbd> or <kbd>Ctrl K</kbd> to find a drawing, go to a page, or
run an action such as **New drawing**, **Rename**, or **Move to folder**.

When many drawings match, the palette lists the best 50 and says how many there
are. Type more to narrow them down, or search on **All drawings**, which has no
limit.

## Export

To save a drawing to your computer without opening it, open its **⋯** menu on
a card or in the sidebar and choose **Export .excalidraw**. The file includes
the drawing's images. Open it in any Excalidraw, or
[import](/docs/import/#from-files) it again.

## Trash

**Move to trash** keeps a drawing or folder for 30 days. Open **Trash** to
restore it or to delete it forever. After 30 days, the app deletes it
automatically.
