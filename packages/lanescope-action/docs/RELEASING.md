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
| `promote` | After approval, moves the major tag to `vX.Y.Z` (must exist): the one forced push, of that tag only, with a lease on its previous commit. Warns when the release repository is public and the version has no release. From `main` only. | `ACTION_PUBLISH_DEPLOY_KEY` (promote job) |

The logic is in `scripts/mirror.mjs` and is tested against bare repositories (`test/mirror.test.ts`).

## One-time setup

1. **Release repository** `selcukc34/lanescope-action`, private until the first public release. Settings > General: turn off Issues, Wiki, Projects and Discussions; description "Release mirror of packages/lanescope-action in selcukc34/lanescope".
2. **Access for private testing** (while private): in the release repository, Settings > Actions > General > Access: "Accessible from repositories owned by the user", so a private test repository can run `uses: selcukc34/lanescope-action@v1`.
3. **Deploy key**: make a key pair on your machine (`ssh-keygen -t ed25519 -N "" -C "lanescope-action publish" -f <temp folder>/lanescope_action_publish`). Add the public key to the release repository (Settings > Deploy keys > Add deploy key, **Allow write access**). Delete the key files once step 4 is done.
4. **Environment** in this repository: Settings > Environments > New environment `action-publish`: Required reviewers: the maintainer (leave "Prevent self-review" off when the maintainer runs the workflow); Deployment branches and tags: selected branch `main`; Environment secret `ACTION_PUBLISH_DEPLOY_KEY` = the private key file's whole text.
5. **Immutable releases** in the release repository (Settings > General > Releases > "Enable release immutability"), if offered while private; otherwise on the publication day.

## Releasing a version

1. In a pull request: `package.json` version `X.Y.Z`, `CHANGELOG.md` heading `## X.Y.Z - YYYY-MM-DD`; merge it.
2. Run the workflow on `main`: `version` X.Y.Z, mode `dry-run`. Read the job summary (release note draft) and, if wanted, the tree artifact.
3. Run it with mode `release`; approve the `action-publish` deployment. The release repository gets a commit "lanescope-action X.Y.Z from selcukc34/lanescope@&lt;sha&gt;" and the tag `vX.Y.Z`; this repository gets `lanescope-action-vX.Y.Z`.
4. In the release repository: Releases > Draft a new release > tag `vX.Y.Z`, title `vX.Y.Z`, paste the release note from the build job's summary. Public repository: tick **Publish this Action to the GitHub Marketplace** (each release that should be listed needs it), check the categories, **Publish release** (2FA).
5. Run the workflow with mode `promote` (the same version); approve. `v1` now points to `vX.Y.Z`.
6. Check a workflow that uses `selcukc34/lanescope-action@v1`.

## Publication day (first public release)

`v1.0.0` and `v1` already exist and were tested while the repository was private; the screenshots are in `publish/docs/images/` and the README shows them.

1. Release repository: Settings > General > Danger Zone > Change visibility > **Public**.
2. Settings > General > Releases: **Enable release immutability** (if not done).
3. Settings > Rules > Rulesets > New tag ruleset "Release tags": target tags matching `v*.*.*`; rules **Restrict updates** and **Restrict deletions**; no bypass. (`v1` does not match and stays movable.)
4. Accept the GitHub Marketplace Developer Agreement (the banner on `action.yml`, or the release form).
5. Releases > Draft a new release > choose the existing tag `v1.0.0`, title `v1.0.0`, paste the release note of the 1.0.0 build (the workflow run's summary or artifact `release-notes.md`), tick **Publish this Action to the GitHub Marketplace**, primary category "Code review", another category "Continuous integration", **Publish release** (2FA).
6. Open `https://github.com/marketplace/actions/lanescope-twx-diff` and check the listing and the README.
7. Run the workflow with mode `promote`, version `1.0.0`: `v1` already points there, and the release check no longer warns.
8. Here: `packages/lanescope-action/README.md` (Status), the root README and CLAUDE.md say "published".
