# Contributing

Thanks for your interest. Excaliself is a small project run in spare time, so
there is no promise of support or reviews. Forks are welcome.

## Setup

See [Local development](./README.md#local-development) in the README. To work
without Postgres, run `pnpm dev:preview` and open `/preview/login`.

## Checks

Run these before you open a pull request:

```bash
pnpm test
pnpm typecheck
pnpm lint
```

The tests need Node 22. While editing, pass paths to check only those files:

```bash
pnpm lint src/lib/concurrency.ts
pnpm test src/lib/concurrency.test.ts
```

`pnpm lint:fix` and `pnpm format` also accept paths. Without paths, all three
Biome commands still run on the whole project.

### Rerunning tests as you edit

For repeated changes, start Vitest once and leave it running in a terminal:

```bash
pnpm test:watch src/features/mcp/scene/library.test.ts
```

Saving the test or a module it imports reruns the affected tests in your
selection. Press `q` to quit. The full pre-PR check above still runs once
and exits.

For a local bundling check, use `pnpm build:check`. It builds the client and
server but skips Nitro's gzip and Brotli files. It writes the same `.output`
directory as `pnpm build`. Run `pnpm build` again before deploying that
directory or checking how the server delivers compressed assets.

## Updating Excalidraw

`@excalidraw/excalidraw` is pinned to an exact pre-release build from
Excalidraw's `release` branch, the code that excalidraw.com runs. Stable
releases are about a year apart.

To update it:

1. Pin the newer build: `pnpm add -E @excalidraw/excalidraw@<version>`.
2. Read the "Unreleased" part of its
   [changelog](https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/CHANGELOG.md)
   for breaking changes.
3. Run the checks. The tests in `src/features/mcp` compare the server's own
   drawing code with the real package, so they show what to port.
4. Run `pnpm tsx scripts/export-fonts.ts` and
   `pnpm tsx scripts/font-widths.ts`, which read the package's fonts.

## Pull requests

- Keep each pull request small and about one thing.
- Say what changes for a user, and how you tested it. Add a screenshot for UI
  changes.
- Add or update tests when you change behavior.
- If a user or self-hoster sees the change (a feature, a setting, an env var, a
  limit), update the docs in `landing/src/content/docs/` in the same pull
  request.
- After a schema change, run `pnpm db:generate` and commit the migration.
- For a large change, open an issue first, so we can agree on the approach
  before you spend time on it.

## Running tests in parallel worktrees

During development, run the files that exercise the change, for example
`pnpm test src/features/mcp/review`. Have one agent run the full checks for
the final revision. Share that result with reviewers of the same revision.
On a shared machine, use `pnpm test --maxWorkers=4` or lower it to two
when other worktrees are busy. This bounds simultaneous databases and
browser environments, at the cost of a longer run on an idle machine.

Tests in `.test.tsx` get jsdom. Plain `.test.ts` files run in Node unless they
start with `// @vitest-environment jsdom`. Use that directive for a browser
API or a module that needs the DOM at import time.
