# Releasing lanescope-action

lanescope-action is developed here, in `packages/lanescope-action`. Users run it from a separate repository, **`selcukc34/lanescope-action`** (the release repository), which holds only what the action needs and is listed on GitHub Marketplace. Nobody commits to the release repository by hand: `.github/workflows/publish-action.yml` writes to it, and its README sends issues and pull requests here.

## What goes into the release repository

`npm run assemble -w lanescope-action` builds the bundle and copies an allow-list of files into `local/output/lanescope-action/publish/` (the release tree):

| Path in the release repository | Source in this package |
| --- | --- |
| `action.yml` | `action.yml` (the only action metadata file, at the root) |
| `dist/lanescope-action.cjs` | built by `npm run build` (no source map) |
| `THIRD_PARTY_NOTICES.txt` | built by `npm run build` from the bundled packages (`scripts/notices.mjs`) |
| `README.md` | `publish/README.md` (the Marketplace page; its inputs and outputs tables are made from `action.yml` by `npm run docs`) |
| `SECURITY.md` | `publish/SECURITY.md` |
| `CHANGELOG.md` | `CHANGELOG.md` |
| `LICENSE` | `LICENSE` |
| `docs/images/*.png` | `publish/docs/images/*.png` (screenshots the README shows) |

No workflow, source, test or `node_modules` file goes there. The same commit gives the same bytes (`test/publish.test.ts` builds twice and compares). The source commit and the bundle's sha256 go into the release note, not into the tree.

Checks before the tree is written: the version is `X.Y.Z` and the version of `package.json`; `CHANGELOG.md` has a non-empty `## X.Y.Z` section (a release needs a dated heading, `## X.Y.Z - YYYY-MM-DD`; `## X.Y.Z (unreleased)` passes a dry run only); the README tables match `action.yml`; every screenshot the README shows exists; `action.yml`'s name, description (at most 125 characters) and branding. After it: `scripts/audit-tree.mjs` (private product names, home folders, e-mail addresses, tokens and keys, zip bytes, the synthetic test exports, and with `--deny <file>` a local list of real app names) and gitleaks.

## Tags

| Tag | Where | What |
| --- | --- | --- |
| `vX.Y.Z` | release repository | One version, pushed once by mode `release`; never moved. The GitHub Release (and the Marketplace listing) is made from it. |
| `v1` (the major version) | release repository | Moved by mode `promote` to the latest `1.y.z`, so `uses: selcukc34/lanescope-action@v1` gets fixes. It never has a release, so immutable releases do not lock it. |
| `lanescope-action-vX.Y.Z` | this repository | The commit the version was built from, tagged by mode `release`. It does not start `release.yml`, which runs on `v*` tags (Lanescope's). |

## The workflow

Actions > **Publish lanescope-action** > Run workflow, with `version` and `mode`:

| Mode | Runs | Secret |
| --- | --- | --- |
| `dry-run` (default) | Version checks, the CI checks (`ci.yml`), build, assemble, privacy check and gitleaks on the tree; the tree as a workflow artifact, the release note draft in the job summary. Any branch. | none |
| `release` | All of `dry-run` (with the dated CHANGELOG heading), then, after approval in the `action-publish` environment, pushes the artifact's tree to the release repository's `main` with the tag `vX.Y.Z` (an existing tag is an error; nothing is forced), then tags the source commit `lanescope-action-vX.Y.Z`. From `main` only. | `ACTION_PUBLISH_DEPLOY_KEY` (publish job) |
| `promote` | After approval, moves the major tag to `vX.Y.Z` (must exist): the one forced push, of that tag only, with a lease on its previous commit. Warns when the release repository is public and the version has no release (a private repository is not visible to the workflow's token: no check, as intended for the first version). From `main` only. | `ACTION_PUBLISH_DEPLOY_KEY` (promote job) |

The logic is in `scripts/mirror.mjs` and is tested against bare repositories (`test/mirror.test.ts`).

## One-time setup (while the release repository is private)

1. **Release repository** `selcukc34/lanescope-action`, private until the publication day. Settings > General: turn off Issues, Wiki, Projects and Discussions; description "Release mirror of packages/lanescope-action in selcukc34/lanescope".
2. **Access for private testing**: in the release repository, Settings > Actions > General > Access: "Accessible from repositories owned by the user", so a private test repository can run `uses: selcukc34/lanescope-action@v1`.
3. **Deploy key**: make a key pair on your machine (`ssh-keygen -t ed25519 -N "" -C "lanescope-action publish" -f <temp folder>/lanescope_action_publish`). Add the public key to the release repository (Settings > Deploy keys > Add deploy key, **Allow write access**). Delete the key files once step 4 is done.
4. **Environment** in this repository: Settings > Environments > New environment `action-publish`: Required reviewers: the maintainer (leave "Prevent self-review" off when the maintainer runs the workflow); Deployment branches and tags: selected branch `main`; Environment secret `ACTION_PUBLISH_DEPLOY_KEY` = the private key file's whole text.

## The first version, while private (no GitHub Release)

No GitHub Release is created in the private repository: once immutable releases are on, a release is locked, and the documentation does not describe ticking the Marketplace checkbox on a release made earlier. The release is created on the publication day, from the tag pushed now.

1. Screenshots in `publish/docs/images/` and shown by `publish/README.md` (absolute URLs at `v1.0.0`: the Marketplace page is not documented to resolve relative images; they show once the repository is public); `CHANGELOG.md` heading `## 1.0.0 - YYYY-MM-DD`; merged to `main`. (The tree of `v1.0.0` is fixed once pushed.)
2. Run the workflow on `main`: `version` 1.0.0, mode `dry-run`. Read the job summary (release note draft) and, if wanted, the tree artifact.
3. Run it with mode `release`; approve the `action-publish` deployment. The release repository gets its first commit "lanescope-action 1.0.0 from selcukc34/lanescope@&lt;sha&gt;" and the tag `v1.0.0`; this repository gets `lanescope-action-v1.0.0`. **Keep the release note** of this run (job summary, or `release-notes.md` in the tree artifact, kept 90 days): it is pasted on the publication day.
4. Run it with mode `promote`, version 1.0.0; approve. `v1` points to `v1.0.0`. (The repository is private, so the workflow does not check for a release.)
5. In the private test repository, run a workflow with `uses: selcukc34/lanescope-action@v1` on a pull request.

## Publication day

`v1.0.0` and `v1` exist and were tested; there is no release yet.

1. Release repository: Settings > General > Danger Zone > Change visibility > **Public**.
2. Settings > General > Releases: **Enable release immutability**.
3. Settings > Rules > Rulesets > New tag ruleset "Release tags": target tags matching `v*.*.*`; rules **Restrict updates** and **Restrict deletions**; no bypass. (`v1` does not match and stays movable.)
4. Accept the GitHub Marketplace Developer Agreement (the banner on `action.yml`, or the release form).
5. Releases > **Draft a new release** > choose the **existing** tag `v1.0.0`, title `v1.0.0`, paste the release note kept from the 1.0.0 `release` run, tick **Publish this Action to the GitHub Marketplace**, primary category "Code review", another category "Continuous integration", **Publish release** (2FA).
6. Open `https://github.com/marketplace/actions/lanescope-twx-diff` and check the listing and the README.
7. Here: `packages/lanescope-action/README.md` (Status), the root README and CLAUDE.md say "published".

## Later versions (public repository)

1. In a pull request: `package.json` version `X.Y.Z`, `CHANGELOG.md` heading `## X.Y.Z - YYYY-MM-DD`, and the screenshot URLs in `publish/README.md` at `vX.Y.Z` (`raw.githubusercontent.com/selcukc34/lanescope-action/vX.Y.Z/docs/images/...`; assemble refuses another tag); merge it.
2. Run the workflow on `main` with mode `dry-run`, then `release` (approve).
3. In the release repository: Releases > Draft a new release > tag `vX.Y.Z`, title `vX.Y.Z`, paste the release note from the build job's summary, tick **Publish this Action to the GitHub Marketplace** (each listed release needs it), **Publish release** (2FA).
4. Run the workflow with mode `promote`, version X.Y.Z (approve): `v1` moves to `vX.Y.Z`. Run it after step 3: on a public repository, promote warns when the version has no release yet.
5. Check a workflow that uses `selcukc34/lanescope-action@v1`.
