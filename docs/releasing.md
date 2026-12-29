# Releasing

The `Docker` workflow (`.github/workflows/docker.yml`) builds the image and
boots both deploy compose files against it on app PRs and every main or release
tag push. For changes confined to the landing site, Markdown documentation,
docs images or the license, the required PR jobs report success after checking
the diff. App CI also skips its expensive steps on those main pushes. When
the base commit is unavailable both workflows run in full. Pushes then
publish to `ghcr.io/maciekzygmunt/excaliself` and `maciekzygmunt/excaliself` on
Docker Hub, and update the Docker Hub overview from `docs/dockerhub.md`:

- push to `main` → `:main`
- tag `v1.2.3` → `:1.2.3`, `:1.2` and `:latest`

To cut a release, first set `version` in `package.json` to `1.2.3` and merge
that to `main`. The app shows this version under **Settings → Instance**. Then
tag `main` and push the tag:

```bash
git checkout main && git pull
git tag v1.2.3
git push origin v1.2.3
```

The workflow fails if the tag and `package.json` do not match.

Then write release notes on the GitHub release for that tag. The
[update server](../update-server/README.md) offers a version to admins once its
GitHub release is published.

## One-time setup

The first publish creates the package as private. Make it public once under
the package's **Settings → Danger Zone → Change visibility**, or anonymous
pulls (and Coolify) fail. Check with `docker logout ghcr.io && docker pull
ghcr.io/maciekzygmunt/excaliself:main`.

Docker Hub needs the repo variable `DOCKERHUB_USERNAME` and the repo secret
`DOCKERHUB_TOKEN`: a personal access token with **Read, Write, Delete** scope.
`peter-evans/dockerhub-description`, which writes the overview, asks for that
scope. Pushing images needs only Read & Write.
