---
title: "Excaliself MCP: connect Claude, ChatGPT, and other AI clients"
description: Let Claude, ChatGPT, Claude Code, and other MCP clients find, read, create, import, change, export, comment on, and trash drawings, with every drawing change applied only by you.
---

Excaliself has an [MCP](https://modelcontextprotocol.io) server at `/api/mcp`.
Your AI client brings the model, so the instance needs no LLM API key.

In Excaliself, open **Settings**, then **AI assistants**. Each assistant has a
row: click **Connect** and follow the steps. Most clients sign in with OAuth:
they open an Excaliself page where you sign in and click **Allow**. You need
no token.

## Claude

This works in Claude on the web, on desktop, and on mobile.

1. Under **AI assistants**, click **Connect** on the Claude row, then
   **Add to Claude**. Claude opens its **Add custom connector** dialog with
   the name and URL filled in. Click **Continue**.
2. Keep **OAuth** as the sign-in method, choose
   **Automatic registration (DCR)**, and click **Add**.
3. When Excaliself opens, sign in if you need to, with your password or
   single sign-on, and click **Allow**.

To add it by hand instead, open **Customize**, then **Connectors** in Claude,
click **+ Add**, then **Add custom connector**, and enter the URL
`https://<your instance>/api/mcp`. Then follow steps 2 and 3.

Anthropic's servers connect to your instance, not your browser. The instance
must be on the public internet over HTTPS on the standard port 443, with an
IPv4 address. Claude can't connect to a URL with another port, such as
`https://draw.example.com:8443`. If a firewall stands in front of it, allow
Claude's IP range `160.79.104.0/21`.
When the instance runs on plain HTTP, on a private address, or on another
port, the settings page says that Claude can't reach it.

## ChatGPT

OpenAI lets you add a custom MCP server on the web only. Full tool access
needs a Business, Enterprise, or Edu plan. On other plans, ChatGPT may limit
the server to read tools. On Business plans, only workspace admins and
owners can add one. On Enterprise and Edu, admins choose who can.

1. Under **AI assistants**, click **Connect** on the ChatGPT row, and copy
   the server URL.
2. In ChatGPT, open **Plugins**. Click **+**, then **Add custom MCP server**.
3. Name it Excaliself, paste the URL, and choose **OAuth**.
4. Accept the warning, click **Create as a plugin**, and install it. When
   Excaliself opens, click **Allow**.

Like Claude, ChatGPT connects from its own servers, so the instance must be
on public HTTPS.

## Claude Code

Claude Code signs in with OAuth too, and it also works with an instance on
your own network:

```bash
claude mcp add --transport http excaliself https://draw.example.com/api/mcp
```

Then run `/mcp` in Claude Code, choose **excaliself**, and sign in.

## Other clients

For clients that use Streamable HTTP, the URL is
`https://<your instance>/api/mcp`. A client that supports OAuth with
dynamic client registration signs in by itself.

Otherwise, create an access token: under **AI assistants**, click
**New token** in **Access tokens**. Copy the token: you see it only once.
Then send the header `Authorization: Bearer <token>`. For Claude Code:

```bash
claude mcp add --transport http excaliself https://draw.example.com/api/mcp \
  --header "Authorization: Bearer exs_..."
```

Claude Desktop can also connect through
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote), which needs Node.
Open **Settings**, then **Developer**, then **Edit Config**, add this to
`claude_desktop_config.json`, and restart Claude Desktop:

```json
{
  "mcpServers": {
    "excaliself": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://draw.example.com/api/mcp",
        "--header",
        "Authorization:${AUTH_HEADER}"
      ],
      "env": { "AUTH_HEADER": "Bearer exs_..." }
    }
  }
}
```

## Try it in preview mode

In [preview mode](/docs/environment/#previews), the instance has a public
access token for the example admin: `exs_preview-mode-public-token`. Use it
to try a client, or to let an MCP inspector list the tools, with no sign-in:

```bash
docker run -d --rm --name excaliself-preview -p 127.0.0.1:3000:3000 -e PREVIEW_MODE=true ghcr.io/maciekzygmunt/excaliself
claude mcp add --transport http excaliself-preview http://localhost:3000/api/mcp \
  --header "Authorization: Bearer exs_preview-mode-public-token"
```

Only preview mode makes this token. Other instances refuse it. Stop the
preview with `docker stop excaliself-preview`.

### Over stdio

With `MCP_STDIO=true`, the preview also serves MCP on its standard input and
output, so your client starts the container itself and stops it when it
quits. For Claude Code:

```bash
claude mcp add excaliself-preview -- docker run -i --rm -p 127.0.0.1:3000:3000 -e PREVIEW_MODE=true -e MCP_STDIO=true ghcr.io/maciekzygmunt/excaliself
```

For Claude Desktop, in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "excaliself-preview": {
      "command": "docker",
      "args": [
        "run", "-i", "--rm", "-p", "127.0.0.1:3000:3000",
        "-e", "PREVIEW_MODE=true", "-e", "MCP_STDIO=true",
        "ghcr.io/maciekzygmunt/excaliself"
      ]
    }
  }
}
```

The client acts as the example admin. To watch its drawings appear live,
open `http://localhost:3000/preview/login`. Without the `-p` option, the
client still works, but you can't open the app.

## Tools

- `list_spaces` lists the spaces you can use: your private space and every
  [shared space](/docs/team-space/) you are in, empty ones included. An admin
  sees every shared space. It also says where you
  [can edit and where you can only view](/docs/team-space/#edit-or-view).
  Wherever a tool takes a space, the client can pass
  its ID or its name, such as `team` or `Design`. If two shared spaces have
  the same name, the tool refuses the name and asks for the ID.
- `list_drawings`, `search_drawings`, and `list_folders` find drawings, with
  their space and folder. Each can show one space only.
- `read_drawing` describes a drawing: its shapes, text, and what the arrows
  connect. It includes HTML screen titles, element IDs and the first five
  button destinations on each screen. Pass
  `embedId` to [inspect one screen](#connect-html-screens).
- `export_drawing` exports a drawing as a PNG or SVG image, for example to put
  it in your documentation. `export_scene` exports it as an `.excalidraw`
  file. See [Export a drawing](#export-a-drawing).
- `create_drawing` makes a new drawing in your private space or in a
  [shared space](/docs/team-space/) you are in, optionally in a folder. Use
  Team library items on their own or combine them with shapes, arrows,
  [clickable HTML screens](#connect-html-screens) and a Mermaid flowchart.
  Mermaid `style` lines color the nodes (`fill` and `stroke`, as hex or named colors).
  It returns a picture of the new drawing and its layout issues.
- `preview_drawing` and `preview_drawing_edit` show what `create_drawing` or
  `edit_drawing` would make, as a picture with a list of layout issues,
  without saving or proposing anything. See
  [Check a drawing before you see it](#check-a-drawing-before-you-see-it).
- `import_scene` makes a new drawing from a `.excalidraw` file, as
  Excalidraw's **Save to file** writes it, with its images. It takes an
  optional name, space, and folder, like `create_drawing`. The whole call can
  be up to 4 MB. The server refuses a scene that Excalidraw can't open, and
  tells the client why. Images that the file does not carry show as
  placeholders.
- `list_library_items` lists the items in your [Team library](/docs/team-library/),
  if you are in Team:
  each item's ID, name, element types, a text sample, and size. To place copies,
  pass `libraryItems: [{ id, x, y }]` to `create_drawing` or `edit_drawing`.
  `x` and `y` set the top-left corner of each copy. Items with images can't
  be placed, because the library does not keep image files.
- Team members can use `import_library` to add the items of a
  `.excalidrawlib` file to the Team library. They appear in every Team
  member’s Library panel right away. The tool returns
  each item's ID with the same details as `list_library_items`, so the client
  can place them at once. Each item can have up to 500 native elements. If
  any item contains an image or cannot be placed, the whole import fails and
  the client learns which items to fix. Importing the same file again
  returns the IDs of the items already there. Existing items never change. The
  [library limits](/docs/team-library/#limits) apply. Keep the HTTP request
  under 4 MB and send large libraries as JSON text.
- `edit_drawing` proposes a change to an existing drawing: shapes, text, and
  arrows or HTML screens to add, change, or remove, and images to add. Nothing changes until
  you click **Apply**.
  See [Change a drawing](#change-a-drawing). `get_drawing_edit` tells the
  client whether you applied it.
- `create_folder` makes a folder in your private space or in a shared space
  you are in, optionally inside another folder.
- `move_drawing` moves a drawing into a folder, or to the top of its space.
  With a destination space, it moves the drawing to another
  [shared space](/docs/team-space/#move-work-between-shared-spaces) you are in,
  optionally into a folder there. `move_folder` does the same for a folder and
  everything in it. A move between spaces takes two calls. The first moves
  nothing. It tells the client who loses access and who gains it, so the
  client can ask you. Only the second call moves the item, and only if it
  repeats that preview within 10 minutes: the same item, spaces, and folder,
  with a receipt the server signed. If anything changed, or the item moved
  somewhere else in between, nothing moves. The server checks that a matching
  preview came first, but it cannot check that you said yes: asking you is up
  to the client. A client cannot move anything into or out of your private
  space.
- `trash_drawing` and `trash_folder` move a drawing, or a folder with
  everything in it, to the trash. `restore_drawing` and `restore_folder` take
  them out again.
- `list_comments` reads a drawing's [comment threads](/docs/comments/), with
  the shape each one is pinned to. `add_comment` starts a thread on a shape
  or on the drawing, `reply_to_comment` replies, and `resolve_comment`
  resolves or reopens a thread. Comments appear at once, shown as yours
  "via" the client's name.

## Style a drawing

Ask for “a clean architecture diagram with straight lines, square corners and a
regular font.” The client can set `style` once in `create_drawing`, including
when Mermaid lays out the diagram.

```json
{
  "name": "Request path",
  "mermaid": "flowchart LR\n  web[Web app] --> api[API] --> db[(Database)]",
  "style": { "roughness": 0, "roundness": "sharp", "fontFamily": "normal" }
}
```

These settings apply to shapes, connectors, text and Mermaid subgraphs.
Library copies and HTML screens keep their own appearance. A field on an
individual element overrides the drawing style for that element and its label.
The same fields work on new elements in `edit_drawing`'s `add` list.

- `fontFamily` accepts `hand-drawn` (Excalifont, the default), `normal` (Nunito)
  or `code` (Cascadia Code). Labels wrap and shapes size to fit the chosen font.
- `roughness` sets the stroke to clean (`0`), hand-drawn (`1`, the default) or
  extra sketchy (`2`).
- `fillStyle` sets how a background color fills a shape. Choose `solid` (the
  default), `hachure` or `cross-hatch`.
- `roundness` sets corners and bends to `sharp` or `round` (the default).
- `opacity` ranges from `0` (invisible) to `100` (fully opaque, the default).
- `textAlign` accepts `left`, `center` or `right`. By default, labels are centered
  and standalone text and subgraph titles align left.

## Check a drawing before you see it

Excaliself asks your AI client to inspect a PNG, fix layout problems and
preview again before it creates a drawing or sends you a proposal. This works
out of the box with the MCP connection. It needs no extra software or API key.

- `preview_drawing` takes the content of `create_drawing`. The client adds
  the name and destination when it creates the drawing.
- `preview_drawing_edit` takes the changes from `edit_drawing`. The client
  adds a summary when it sends you the proposal.

Previews save nothing and never ask you to approve a draft. Your client
decides whether to use the tools. You still choose **Apply** or **Discard**
on the final proposal.

The server renders the PNG in memory with the same renderer as
`export_drawing`. You can leave the drawing closed. A client with image
support can inspect the PNG, and a text-only client can still read the
layout issues. The PNG is at most 1568 pixels on its longest side.

An edit preview shows the result of **Apply** on the current drawing.
If someone edits the drawing before the client sends the proposal, the
result can change. When the whole drawing would be too small to read, it
shows the area around the change. The client can ask for the whole drawing
or only the change.

Each issue points to existing elements by ID and new ones by their place
in the input, such as `elements[2]` or `add[0]`. The checks flag likely
problems and can miss some or flag intentional choices.

- Overlaps between shapes, text, images and screens. The checks allow
  nested shapes, bound labels and parts of the same group.
- Text that runs past a shape's edge.
- Arrows that cross unrelated shapes or lose an endpoint during an edit.
- Elements hidden under an HTML screen.
- New shapes or labels that use a different stroke or font from the rest
  of the drawing.
- HTML content that may need scrolling to fit the screen.

For HTML screens the preview also lists buttons without a destination and what the
sanitizer removes, such as scripts, remote images, and CSS that loads files.

`create_drawing` returns the same picture and issues for the drawing it made.
If that picture fails, the drawing is still created, and the result says so.
A client that doesn't want the picture can pass `"feedback": false`.

### HTML screens in previews

The preview shows a wireframe of the sanitized HTML, including text, form
controls, inline images and basic styling. This helps the client spot missing
content and estimate whether it fits. The wireframe approximates the layout.
Fonts, shadows, grid and positioning can look different on the canvas.
The preview runs no scripts and loads no external resources.

### What a preview can't show

- Exports have no emoji font. A note names text with characters that the
  picture leaves out.
- A website embed appears as a placeholder.
- An image whose file the server doesn't have yet, for example one that was
  just pasted, is blank.

## Change a drawing

Ask your AI client for a change, for example "Add a CDN in front of the API".
The client reads the drawing and proposes the change. The drawing does not
change yet.

The client can also place items from your Team library, for example "Add a
login form made from the library's buttons". Each copy keeps its groups, labels,
and arrows. The library item does not change.

The client can add images too, for example a screenshot or a picture it made,
and point arrows and text at them. It sends each image in the call as a data
URL: PNG, JPEG, GIF, WebP, SVG, BMP, ICO, or AVIF, up to 2 MB each. The whole
call can be up to 4 MB, and a drawing holds up to 20 MB of images. The server
does not download images from links. Most AI clients write the image out as
text, so this works best for small images and SVG.

1. Open the drawing in Excaliself. The client gives you its link. If the
   drawing is open already, the proposal shows at once.
2. A card shows a preview of the drawing after the change: new elements in
   green, changed ones in blue, and removed ones in red. Click the preview to
   open it larger, on a canvas you can zoom and pan but not edit.
3. Click **Apply** or **Discard**.

On **Apply**, your browser makes the change on your canvas, as if you drew
it. Everyone with the drawing open sees it live, and you can undo it with
<kbd>⌘Z</kbd> or <kbd>Ctrl Z</kbd>. The client learns whether you applied or
discarded it.

- Only you see the card, in each of your tabs on that drawing. Other members
  and guests see the change only after you apply it.
- If someone changes the same shapes before you click **Apply**, nothing is
  applied. The client reads the drawing again and proposes the change again.
- A proposal expires after 30 minutes. A new proposal for the same drawing
  replaces the old one. Proposals are kept in memory, so a restart of the
  instance drops them, and nothing changes.

### Connect HTML screens

Ask your client to “Create a clickable trip planner with an overview, a
packing checklist and a button to go back.” Excaliself tells the client
about prototypes when it connects. The tool descriptions include a working
example. If your client has cached an older tool list, reconnect it.

With `create_drawing`, the client can create up to ten linked
[HTML screens](/docs/web-embed/) in one call. It can leave out the
coordinates to place the screens in a row, or set both `x` and `y` on
a screen to position it manually.

```json
{
  "name": "Trip planner",
  "embeds": [
    {
      "id": "overview",
      "html": "<h1>Overview</h1><button id='next'>Start packing</button>",
      "links": [{ "button": "next", "to": "packing" }]
    },
    {
      "id": "packing",
      "html": "<h1>Packing list</h1><label><input type='checkbox'> Water</label><button id='back'>Back</button>",
      "links": [{ "button": "back", "to": "overview" }]
    }
  ]
}
```

Each `button` matches a button's HTML ID. Each `to` names a screen in the
same call. The result includes the drawing URL and a `screenIds` map from
these local names to the saved element IDs.

For an existing drawing, use the same `embeds` field in `edit_drawing`.
A destination can also be an existing screen's element ID. You can
inspect the proposed HTML before you click **Apply**.

To inspect a screen, call `read_drawing` with the drawing's `id` and
the screen's element ID as `embedId`. It returns `html`, `buttons` and
`links`. Use the exact `key` from each button, especially when labels
repeat or a button has no HTML ID.

Use `change` with the screen's element ID to update `x`, `y`, `width`,
`height`, `html` or `links`. Omitting `links` keeps links on surviving
buttons with unique IDs or unambiguous labels. Passing an empty list clears them.

## Export a drawing

Ask your AI client for an image, for example "Put the System overview drawing
in the README as an SVG". The image looks like Excalidraw's own
**Export image**:

- **PNG** (the default) is a bitmap that every client can show. It has twice
  the drawing's size by default, so it stays sharp on high-density screens.
  A PNG can be at most 4096 × 4096 pixels.
- **SVG** stays sharp at any size. It contains the drawing's fonts, so its text
  looks the same everywhere, also in an `<img>` tag. Because of the fonts, a
  small drawing is still about 40 KB.

PNG and SVG exports show the title of each HTML screen as a placeholder.
Use `export_scene` to keep the HTML and its button destinations. Previews
show [wireframes of HTML screens](#html-screens-in-previews).

A PNG has no emoji font, so each emoji in its text becomes a space. A sign
that the text's font does not have, such as an arrow, comes from one of
Excalidraw's other fonts. An SVG leaves emoji to the viewer's system font.

The client can also ask for dark mode, a transparent background, more or less
space around the drawing, and a different size.

The image comes back to the client as an attachment. Claude Code saves it to a
file and copies it where you want it.

### As an `.excalidraw` file

Ask for the drawing as a file, for example "Save the System overview drawing
as an .excalidraw file in docs/". The file is the same as what Excalidraw's
**Save to file** writes, so Excalidraw, excalidraw.com, and Excaliself's
[import](/docs/import/) open it. If someone has the drawing open, the file
has their latest changes.

Images are left out unless the client asks for them: their elements stay in
the file, but show as missing images. With images, the file holds them as
base64 text and can get large. A file can be at most 10 MB.

## Limit a client to some spaces

By default a client can use every space you can use, and spaces you join
later. To keep one apart, such as a work assistant that must not see your
private drawings, choose **Only some spaces** and pick them. You see the
choice on the page with **Allow**, and in **New token**.

- The client finds, reads, and changes nothing outside the spaces you pick.
  This also holds when you are an admin.
- **Private** is one of the choices. Without it, the client must name a space
  each time it creates a drawing or folder.
- The Team library works only if you pick Team.
- The limit never gives more access than you have. In a space where you can
  only view, the client can still read and comment.

Under **AI assistants**, each connection and token shows the spaces it can
use. To change them, connect again or make a new token, then disconnect or
revoke the old one. The old one keeps its access until you do.

## Access

A token or a connected app acts as you: it sees what you see, unless you
[limit it to some spaces](#limit-a-client-to-some-spaces), and it can
trash what you can trash. It can create drawings and folders, move drawings
between folders, move drawings and folders between shared spaces after you
confirm, read and write comments, and add items to the Team library.
In a space where you can only view, it can read, export, and comment, but
nothing else.
It cannot change what is in a drawing until you click **Apply**, and it
cannot delete anything permanently. Trashed items stay in **Trash** for 30 days,
where any member who can edit them can restore them. Under **Settings**, then
**AI assistants**, disconnect an assistant or revoke a token at any time.
When an admin deletes a member, that member's tokens and apps stop working.
