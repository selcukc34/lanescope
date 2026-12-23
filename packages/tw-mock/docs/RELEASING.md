# Releasing tw-mock

A tw-mock release is **one file**, `tw-mock.cjs` (Node.js 22 or later (Node 20 is end-of-life; it still works but is not recommended); twx-kit and every dependency bundled), on a GitHub Release of this repository, and a **Docker image** `ghcr.io/selcukc34/tw-mock` on Node.js 24 (`node:24-alpine`, pinned by digest in `docker/Dockerfile`; Dependabot proposes new digests). CI runs the tw-mock tests on Node.js 20, 22 and 24. tw-mock is **not published to npm** (`private: true`).

| What | Where | Made by |
| --- | --- | --- |
| `tw-mock.cjs`, `tw-mock.cjs.sha256`, `THIRD_PARTY_NOTICES.txt` | GitHub Release `tw-mock-vX.Y.Z` (not marked latest: that stays Lanescope's) | `.github/workflows/release-tw-mock.yml` |
| `ghcr.io/selcukc34/tw-mock:X.Y.Z` and `:latest` | GitHub Container Registry | `.github/workflows/docker-tw-mock.yml` |

Tags: `tw-mock-vX.Y.Z`. They never start `release.yml`, whose `v*` matches tag names that start with `v` (Lanescope's); `test/release.test.ts` checks this.

## Once: the environment of the Docker push

In the repository settings (Settings > Environments), create the environment **`tw-mock-docker`** with yourself as a required reviewer, and limit it to the `main` branch and `tw-mock-v*` tags. The push job of `docker-tw-mock.yml` waits for that approval. It pushes with the workflow's own `GITHUB_TOKEN` (`packages: write`); no secret is needed. After the first push, set the package `tw-mock` to public (Packages > tw-mock > Package settings) if it is meant for others, and link it to this repository.

## Each release

1. **Prepare** (a pull request): set the version in `packages/tw-mock/package.json` (and `src/version.ts`; a test keeps them the same), give the CHANGELOG heading the date (`## X.Y.Z - YYYY-MM-DD`, no "unreleased"), and merge.
2. **Dry run**: Actions > Release tw-mock > Run workflow, version `X.Y.Z`, mode `dry-run`. It checks the version and the CHANGELOG, runs CI, builds on Node 20, checks `--version`, writes the SHA-256 and the notes, and keeps the files as the workflow artifact `tw-mock-release`. Nothing is released.
3. **Tag**, on the merged commit of main:

   ```sh
   git tag tw-mock-vX.Y.Z <commit>
   git push origin tw-mock-vX.Y.Z
   ```

   The tag starts the same workflow; it creates the release with the three files and the CHANGELOG section as notes. (Run by hand with mode `release`, it releases a tag that is already pushed.)
4. **Docker, dry run**: Actions > Docker image of tw-mock, version `X.Y.Z`, mode `dry-run`. It downloads the release's `tw-mock.cjs`, checks its SHA-256, builds the image, and tries it: `--version`, not root, Node.js 24, then `init`, `check` (it must find the synthetic export's non-ES5 scripts: exit 1) and `test` (must pass) on a synthetic project written by `scripts/smoke-project.mjs`. Nothing is pushed.
5. **Docker, publish**: the same with mode `publish`; approve the `tw-mock-docker` environment when asked. It pushes `X.Y.Z` and `latest`.

## Check a release

```sh
sha256sum -c tw-mock.cjs.sha256
node tw-mock.cjs --version
docker run --rm ghcr.io/selcukc34/tw-mock:X.Y.Z --version
```
