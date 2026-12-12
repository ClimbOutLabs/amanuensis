# Releasing Amanuensis

This repo follows a simple rule: **users install from release tags, never from `main`.** The `main` branch is active development and may be unstable. Every release must be buildable.

## The release agent and the train

The release agent (`.opencode/agents/release.md`, GOV-18) owns cutting releases. It
evaluates `main` at a daily checkpoint and cuts when at least one user-visible change
has landed since the last published release and `main` is verified green. A fix that
affects install, upgrade, privacy, or data safety expedites the train. Do not tag per
merge. The agent recommends the version from the classification below and the owner
approves the tag. The owner then signs and publishes. Everything between those two
owner touches is the agent's, including merging the image pin pull request below once
CI is green.

## When to cut a release

Cut a new release when:

1. The PRs targeted for the release are merged to `main`.
2. `main` HEAD is verified buildable on the exact head:
   - `pnpm install --frozen-lockfile` succeeds from a fresh checkout
   - `pnpm typecheck` passes
   - `pnpm guide:build` runs as part of `pnpm build`, so each release ships a fresh Aman guide; commit the regenerated `knowledgePack.generated.ts` if it changed
   - `pnpm test` passes (or the focused suites covering the merged changes)

Do not cut a release on an unverified head. If verification fails, fix `main` first.

## Publish the images first

The installer downloads Aman's images instead of building them when `installer/release.json` pins a copy published for the same source. Publish them on the commit you are about to release:

1. In Actions, run the **Images** workflow on `main` with **Publish** on. It builds every Aman image for amd64 and arm64, each on a runner of its own kind, joins the two under the source id the installer computes (`pnpm images:ids`), and checks that each tag holds both.
2. The run pushes a branch `release/pin-images-<run number>` that writes each image's digest into `installer/release.json`. Its summary links to the comparison. Open a pull request from it. The release agent merges it once CI is fully green and the diff touches only `installer/release.json` (standing rule, GOV-18).
3. Cut the release on the commit that merged the pins. The pin changes no image's source id, so the tag's checkout matches what was published.

The first time, make the six packages public in the organization's package settings (`aman-app`, `aman-stt`, `aman-tts`, `aman-calendar-caldav`, `aman-browser`, `aman-browser-gateway`), and check that a logged-out `docker pull` of one pinned reference works. Each later run reuses the same packages.

A dry run (Publish off) builds both architectures and pushes nothing. A pull request that changes `.github/workflows/images.yml` runs it that way.

## How to cut a release

A release is made in three steps: a tag, a signature, and a publish. Only the signature happens on your own machine, because the release key never goes to GitHub.

### 1. Push a version tag on `main`

Tag the verified `main` HEAD and push the tag:

```
git tag v0.2.0 origin/main
git push origin v0.2.0
```

The **Release** workflow (`.github/workflows/release.yml`) starts on the tag. It refuses a tag that is not on `main` or that already has a published release. It builds one installer program per system and architecture the runners support,
each natively on its own runner and smoke-checked with `--version` there:

- Windows x64 and arm64: `aman-windows-x64.exe` and `aman-windows-arm64.exe`, the names the update looks for, plus `Aman-Setup.exe` and `Aman-Setup-arm64.exe`, the downloads a person opens. The setup names never change between releases.
- Mac arm64 and Intel: `aman-darwin-arm64` and `aman-darwin-x64`.
- Linux x64 and arm64: `aman-linux-x64` and `aman-linux-arm64`.
- `amanuensis-v0.2.0.tar.gz`, the source archive that installs and updates unpack.
- `manifest.json`, the release record: the SHA-256 of every file above and the image names for this source.
- `SHA256SUMS`, the same hashes in the form `sha256sum --check` reads.

Verification is layered. Every artifact runs `--version` on a native runner. The
assembled record must list every file, and each setup copy must match its architecture
build. One install-and-first-start smoke per OS family runs against the draft artifacts
where CI allows it, and the release record states which smokes ran.

The workflow ends with a **draft** release that carries all of these files.

### 2. Sign the release record

Download `manifest.json` from the draft release and sign it with the release key. Either of these makes `manifest.json.minisig`:

```
minisign -S -m manifest.json
```

or, with the key as a PKCS#8 Ed25519 file and its 16-character key number:

```
pnpm release:aman-installer sign --manifest manifest.json --key <your key file> --key-num <key number> --out manifest.json.minisig
```

Add `manifest.json.minisig` to the draft release, on the release page or with `gh release upload v0.2.0 manifest.json.minisig`.

### 3. Run the Publish release workflow

Run **Publish release** (`.github/workflows/release-publish.yml`) from the Actions tab. Under **Use workflow from**, pick the tag (for example `v0.2.0`), and type the same tag in the box. A run started from `main` is refused, because the `release` environment only lets version tags in. The run waits for your approval, then:

1. Checks the tag is a version tag on `main`, the one this run started from.
2. Refuses a draft with any file the signed record does not list.
3. Checks every file against the record with the release tool from the tagged source, then again with the release's own `aman verify`. Only the tool has the GitHub token's reach; the release's program runs with no token.
4. Writes `SHA256SUMS` again with the signature in it, and the release page text: how to check a download by hand, with the release key.
5. Reads the draft again, and makes the release public and the latest only if nothing changed since the checks.

A file that does not match stops it, and the release stays a draft.

### No Windows code signing

`Aman-Setup.exe` ships without a Windows publisher certificate, by the owner's decision on 2026-11-10, so Windows shows its "Windows protected your PC" box. People check a download against the signed record instead: every release page carries the steps and the release key, and so does [SECURITY.md](SECURITY.md). A test keeps the key in SECURITY.md the one compiled into Aman. Adding Windows signing later means a signing step in the Windows build job of `release.yml`.

### The `release` environment

Create it in the repository settings, under Environments, **before the first tag**. If it does not exist, GitHub makes it on first use with no reviewer, and nothing waits for your approval. Add the owner as a required reviewer, and under deployment branches and tags allow only tags matching `v*`. Also add a tag ruleset for `v*` that blocks updating and deleting tags, so a tag cannot be moved between the Release run and the publish.

### Dry runs

A pull request that changes the release steps runs the Release workflow as a dry run. It builds every file, signs the record with a key made for that run and thrown away, checks every file against it, and checks `SHA256SUMS`. It publishes nothing; the files are kept on the run for two weeks.

## After cutting a release

1. Update `README.md`: the "Install on your own computer" section names the newest release tag and says whether it includes the installer. Change it to the new tag, and make the `git checkout <tag>` step the default once the release includes `installer/install.sh`.
2. Open a PR with the README change (follow `.github/pull_request_template.md`). The named tag keeps users on the latest stable release.

## Versioning

Tags use `vMAJOR.MINOR.PATCH`:

- `MAJOR` for breaking changes (config format, API, deployment topology).
- `MINOR` for new features.
- `PATCH` for bug fixes.

## Checklist for the release PR

- [ ] The Images workflow published this source and its pin is merged
- [ ] New tag exists at https://github.com/ClimbOutLabs/amanuensis/releases
- [ ] Tag points at a verified `main` HEAD
- [ ] README install section names the new tag
- [ ] Private data scan passes on changed files
