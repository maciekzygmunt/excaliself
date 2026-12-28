<p align="center">
  <img src="public/favicon.svg" width="72" height="72" alt="">
</p>

<h1 align="center">Excaliself</h1>

<p align="center">
  Self-hosted Excalidraw with live collaboration, accounts, folders, and search.<br>
  The <a href="https://excalidraw.com">Excalidraw</a> canvas in a small self-hosted app: live collaboration,
  a shared team space, folders, and search, with every drawing stored in your own Postgres.
</p>

<p align="center">
  <a href="https://excaliself.com"><b>Website</b></a> ·
  <a href="https://excaliself.com/docs/"><b>Docs</b></a> ·
  <a href="README.zh-CN.md"><b>简体中文</b></a> ·
  <a href="https://x.com/0xzygmunt"><b>X</b></a>
</p>

<p align="center">
  <a href="https://www.opensourcealternatives.to"><img src="https://www.opensourcealternatives.to/badge-osa.svg" height="20" alt="As seen on Open Source Alternatives"></a>
  <a href="https://glama.ai/mcp/servers/maciekzygmunt/excaliself"><img src="https://glama.ai/mcp/servers/maciekzygmunt/excaliself/badges/score.svg" height="20" alt="maciekzygmunt/excaliself MCP server"></a>
</p>

<p align="center">
  <img src="docs/images/home-light.png" width="49%" alt="Excaliself home screen in the light theme: a sidebar with starred drawings and folders next to a grid of drawing previews">
  <img src="docs/images/home-dark.png" width="49%" alt="The same home screen in the dark theme">
</p>

<p align="center">
  <img src="docs/images/live-collab.gif" width="100%" alt="Two browsers edit one drawing: a box drawn on the left appears live on the right, an arrow drawn on the right appears on the left, and after a reload every change is still there">
</p>

## Try it in 10 seconds

```bash
docker run --rm -p 127.0.0.1:3000:3000 -e PREVIEW_MODE=true ghcr.io/maciekzygmunt/excaliself
```

Open <http://localhost:3000/preview/login> to sign in as the admin, with example
drawings. To test live collaboration, open
<http://localhost:3000/preview/login?account=new> in a second browser: it signs
in as a new member.

Data lives in memory and is gone when the container stops. For real use, see
[Deploy](#deploy).

If you like it, star the repo. That is how other people find it.

## Features

- **The full Excalidraw editor**, with auto-save. Images pasted into a drawing are stored too.
- **Live collaboration.** Share a drawing by link and edit it together in real time, with live cursors and follow mode. Links can be for members only or for anyone, including guests without an account.
- **Team and shared spaces.** A Team space for everyone, next to each member's private space. Admins can add more shared spaces, for a client or a smaller group, and pick who is in each and who can edit or only view. Shared drawings are always live.
- **Team library.** One Library panel of shapes and icons for the whole team, saved on the server and updated live. Libraries from [libraries.excalidraw.com](https://libraries.excalidraw.com) install into it.
- **Folders, stars, and recents.** Nest folders and drag drawings between them in the sidebar.
- **Search** by title and by the text inside drawings, in the gallery and the command palette (<kbd>⌘K</kbd> / <kbd>Ctrl K</kbd>), which also runs actions.
- **Import from Excalidraw+ (beta).** Bring your scenes, collections, and images over with an Excalidraw+ API key (Settings → Import).
- **Drop files in.** Drag `.excalidraw` files (or `.png`/`.svg` exports with the scene) from your computer onto a folder in the sidebar.
- **Trash** with restore. Deleted items are purged automatically after 30 days.
- **Invite-only accounts.** The first visitor creates the admin account; everyone else joins by invite link.
- **Connect your AI client.** Claude.ai, Claude Code, Claude Desktop, and other MCP clients can find, read, create, and export drawings, propose changes to them, and move them to the trash. Before it shows you anything, a client can preview its drawing as a picture, read layout warnings such as overlapping labels, and fix them. It can also import `.excalidrawlib` files into the Team library. A change waits on the canvas until you click Apply, and then everyone in the drawing sees it live. Clients sign in with OAuth or a personal access token. The instance needs no LLM API key.
- **Single sign-on** with Google Workspace, Microsoft Entra ID, or any OIDC provider (Okta, Authentik, Keycloak). People from your email domains join on their first sign-in, with no invite.
- **Admin tools** under Settings: manage members and roles, create password-reset links, and see instance stats.
- **Light and dark themes**, or follow the system setting, with an optional separate theme for the canvas.

## Deploy

Each path runs the app next to its Postgres database and pulls the prebuilt
image `ghcr.io/maciekzygmunt/excaliself` (amd64 and arm64), so nothing is built
on your server. The same image is on Docker Hub as
[`maciekzygmunt/excaliself`](https://hub.docker.com/r/maciekzygmunt/excaliself).
`latest` is the newest release. The app applies database
migrations when it starts, so updating is running a newer image.

### Docker Compose

```bash
mkdir excaliself && cd excaliself
curl -fsSLO https://raw.githubusercontent.com/maciekzygmunt/excaliself/main/docker-compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/maciekzygmunt/excaliself/main/.env.example
# set POSTGRES_PASSWORD, BETTER_AUTH_SECRET, and BASE_URL in .env
docker compose up -d
```

Open `BASE_URL` (default <http://localhost:3000>). The first visit takes you to
`/setup` to create the admin account. Postgres is not published on the host.
Put a reverse proxy with HTTPS in front of port 3000 for anything public.

To update, run `docker compose pull && docker compose up -d`. To pin a release,
set `EXCALISELF_VERSION` (e.g. `1.0.0`) in `.env`. To build the image from
source instead (needs about 4 GB of RAM), clone the repo and run
`docker compose -f docker-compose.yaml -f docker-compose.build.yaml up -d --build`.
The [docs](https://excaliself.com/docs/docker-compose/) have the details.

### Coolify

1. Add a new resource from the public repository
   `https://github.com/maciekzygmunt/excaliself`, branch `main`.
2. Choose the **Docker Compose** build pack and set **Docker Compose Location** to
   `/docker-compose.coolify.yaml`.
3. Click **Deploy**.

Coolify creates the database, generates the secrets, and assigns a domain, so
there is nothing to configure. If your server has no wildcard domain, first set a
domain on the `excaliself` service with the container port, e.g.
`https://draw.example.com:3000`. Open the domain to create the admin account.
To pin a release instead of `latest`, set
`EXCALISELF_VERSION` (e.g. `1.0.0`) in the resource's environment variables.
Drawings live in the `pgdata` volume and survive redeploys.

### Railway

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/excaliself)

The template runs the app next to a Railway Postgres database. It generates the
auth secret and a domain, so there is nothing to configure. Open the domain to create
the admin account. To set it up by hand or to upgrade, see the
[docs](https://excaliself.com/docs/railway/).

### App stores

- **TrueNAS**: in **Apps**, search for Excaliself (community train). Set
  **App URL** to the address you open it at.
  [Store page](https://apps.truenas.com/catalog/excaliself_community/).
- **Unraid**: in **Apps**, search for Excaliself. Install **postgresql17**
  first. [Store page](https://ca.unraid.net/apps/excaliself-1ulvvg01m0exfg).
- **Portainer**: in the
  [Portainer Templates](https://portainer-templates.as93.net/excaliself) list.

The [docs](https://excaliself.com/docs/app-stores/) have the fields to fill in.

### Configuration

Docker Compose reads these from `.env`. Coolify sets them for you.

| Variable | Required | Description |
|---|---|---|
| `POSTGRES_PASSWORD` | Yes | Password for the bundled Postgres. Use hex (`openssl rand -hex 24`): it goes into a connection URL |
| `BETTER_AUTH_SECRET` | Yes | Session signing secret, at least 32 characters (`openssl rand -base64 32`) |
| `BASE_URL` | Yes in production | Public URL of the instance (default `http://localhost:3000`) |
| `EXCALISELF_VERSION` | No | Image tag to run: `latest` (default), a release like `1.0.0` or `1.0`, or `main` |
| `EXCALISELF_PORT` | No | Host port for the app (default `3000`). `127.0.0.1:3000` keeps it local to a reverse proxy |
| `POSTGRES_USER`, `POSTGRES_DB` | No | Bundled Postgres user and database (default `excaliself`) |
| `EMBED_ORIGINS` | No | Extra HTTPS origins allowed in [Web Embed](https://excaliself.com/docs/web-embed/), separated by commas. See [Website embeds](https://excaliself.com/docs/environment/#website-embeds) |
| `IMAGE_UPLOADS_PER_MINUTE` | No | Image uploads allowed per minute, per IP, in each live drawing (default `30`). See [Environment variables](https://excaliself.com/docs/environment/#limits) |
| `MAX_IMAGE_MB` | No | Largest image a drawing accepts, in MB, from `1` to `20` (default `4`) |
| `LIVE_DRAWING_SEATS` | No | People who can be in one live drawing at once (default `25`) |
| `UPDATE_CHECK` | No | `false` turns off the daily check for a new release (default `true`). The check sends only the version and counts running instances. See [Update check](https://excaliself.com/docs/environment/#update-check) |
| `GOOGLE_*`, `MICROSOFT_*`, `OIDC_*`, `SSO_ALLOWED_DOMAINS`, `SSO_ONLY` | No | Single sign-on. See [Single sign-on](https://excaliself.com/docs/single-sign-on/) |
| `PREVIEW_MODE` | No | `true` runs a throwaway instance for a pull request preview: an in-memory PGlite instead of Postgres, seeded with an admin and example drawings. It ignores `DATABASE_URL` and `BASE_URL` and makes `BETTER_AUTH_SECRET` optional. `/preview/login` signs in as the admin (`admin@example.com` / `preview-password`), `/preview/login?account=new` as a new member. Data is lost on restart. See [PR previews](./docs/pr-previews.md) |
| `PREVIEW_HOSTS` | With `PREVIEW_MODE` behind a domain | Comma-separated hosts a preview answers on, e.g. `*.draw.example.com`. Auth refuses other hosts; localhost always works |

`GET /api/health` returns `200` when the app is up and can reach Postgres.

If the only admin loses their password, see
[Recover admin access](https://excaliself.com/docs/admin-recovery/).

## Connect an AI client (MCP)

Excaliself has an [MCP](https://modelcontextprotocol.io) server at `/api/mcp`.
Your AI client brings the model, so the instance needs no LLM API key.
Ask it to create a clickable prototype from a description. It can lay out HTML screens and connect their buttons in one call.

In Excaliself, open **Settings**, then **AI assistants**, and click
**Connect** on your assistant's row:

- **Claude** (web, desktop, and mobile): **Add to Claude** opens Claude with
  the connector filled in. Click **Continue**, choose
  **Automatic registration (DCR)**, click **Add**, and then **Allow** in
  Excaliself. No token.
- **ChatGPT** (web, Business and Enterprise plans): add a custom MCP server
  under **Plugins** with the URL that the dialog shows, and choose OAuth.
- **Claude Code** signs in with OAuth too:

  ```bash
  claude mcp add --transport http excaliself https://draw.example.com/api/mcp
  ```

  Then run `/mcp` and sign in.

Claude and ChatGPT connect from their own servers, so the instance must be
reachable from the public internet over HTTPS. Claude Code also works on
your own network.

**Other clients** that use Streamable HTTP: the URL is
`https://<your instance>/api/mcp`. A client that supports OAuth with dynamic
client registration signs in by itself. Otherwise, create an access token
under **Access tokens** on the same page, and send the header
`Authorization: Bearer <token>`. See
[the MCP docs](https://excaliself.com/docs/mcp/) for every client.

The tools:

- `list_spaces` lists the spaces you can use, empty ones included: your
  private space, Team, and every other shared space you are in. A tool that
  takes a space accepts its ID or its name, as long as no other space has
  that name. `private` and `team` are reserved IDs.
- `list_drawings`, `search_drawings`, and `list_folders` find drawings, with
  their space and folder.
- `read_drawing` describes a drawing: its shapes, text, and what the arrows
  connect. It does not send the raw Excalidraw JSON.
- `export_drawing` exports a drawing as a PNG or SVG image, for example for
  your documentation. An SVG contains the drawing's fonts. `export_scene`
  exports it as an `.excalidraw` file.
- `create_drawing` makes a new drawing in your private space or in a shared
  space, optionally in a folder, from simple shapes and arrows or a Mermaid
  flowchart.
- `list_library_items` lists the items in the Team library. Pass their IDs
  and positions to `create_drawing` or `edit_drawing` to place copies.
- `import_library` adds the items of a `.excalidrawlib` file to the Team
  library, where every Team member sees them, and returns their IDs.
- `edit_drawing` proposes a change to a drawing: shapes, text, and arrows to
  add, change, or remove. Nothing changes until you click **Apply** on the
  drawing. `get_drawing_edit` tells the client whether you applied it.
- `create_folder` makes a folder in your private space or in a shared space,
  optionally inside another folder.
- `move_drawing` moves a drawing into a folder, or to the top of its space.
  `move_drawing` and `move_folder` also move a drawing, or a folder with
  everything in it, to another shared space. The client first tells you who
  loses and gains access and asks you to confirm. Nothing moves into or out of
  your private space over MCP.
- `trash_drawing` and `trash_folder` move a drawing, or a folder with
  everything in it, to the trash. `restore_drawing` and `restore_folder` take
  them out again.

A token or a connected app acts as you: it sees what you see, or only the
spaces you pick when you connect it, and it can trash what you can trash. It can create drawings and folders, add items to
the Team library, and move drawings between folders, or between shared
spaces once you confirm. It cannot change what is in a drawing until you
click **Apply**, and it cannot delete anything for
good: trashed items stay in Trash for 30 days.
Revoke a token or disconnect an app under Settings at any time. When an admin
deletes a member, that member's tokens and apps stop working.

## Stack

[TanStack Start](https://tanstack.com/start) · React 19 ·
[Better Auth](https://www.better-auth.com) · Postgres + [Drizzle](https://orm.drizzle.team) ·
Tailwind CSS 4 + shadcn/ui on [Base UI](https://base-ui.com) ·
[`@excalidraw/excalidraw`](https://github.com/excalidraw/excalidraw)

## Local development

Requires Node 22, pnpm, and Docker.

```bash
pnpm install
cp .env.dev.example .env                           # works as-is
docker compose -f docker-compose.dev.yaml up -d    # Postgres on 127.0.0.1:5432
pnpm dev                                           # http://localhost:3000
```

`pnpm dev:preview` needs no Postgres and no `.env`: it runs in preview mode
(see `PREVIEW_MODE` above). Open `/preview/login`.

`pnpm test`, `pnpm typecheck`, and `pnpm lint` run the checks.
`pnpm db:generate` creates a migration after a schema change.
Releases are cut from git tags; see [docs/releasing.md](./docs/releasing.md).

## Sponsors

Excaliself is free and MIT. If your team uses it,
[sponsoring](https://github.com/sponsors/maciekzygmunt) pays for the time that
goes into fixes and releases.

## License

[MIT](./LICENSE). There is no promise of support or reviews for contributions,
so feel free to fork it and make it yours.

Built by [Maciej Zygmunt](https://zygmunt.xyz) on top of
[Excalidraw](https://github.com/excalidraw/excalidraw), MIT © Excalidraw.
Excaliself is not affiliated with Excalidraw. "Excalidraw" is a trademark of
its owner; this project uses the open-source `@excalidraw/excalidraw` package.
