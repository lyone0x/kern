# Build and contribute to Kern

[English](CONTRIBUTING.en.md) | [简体中文](CONTRIBUTING.md)

For installation and everyday use, start with the [README](README.md) and [Agent setup guide](guide/AGENT_SETUP.en.md). This document covers source builds, verification and releases.

## Build on Windows

Use Go 1.26+, Node.js 22.12+ and npm. Running the desktop requires WebView2. From the repository root:

```sh
make build
./dist/kern.exe
./dist/kern-cli.exe --version
```

`make` defaults to `build`. If frontend tooling is missing, the build installs dependencies from `frontend/package-lock.json`. After changing the lockfile or switching branches, run `npm --prefix frontend ci --include=dev`. The build regenerates Wails bindings, builds and embeds the desktop frontend, and compiles both executables with `CGO_ENABLED=0`.

Without GNU Make, use Visual Studio's `nmake build` or:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/build.ps1
```

**Root `dist/` is disposable.** Every `make build` or `make dev` removes it before writing `kern.exe` and `kern-cli.exe`. `make clean` only performs that cleanup. Close any program running from `dist/` before rebuilding. Store portable installations and their `data/` outside this directory.

`make dev` builds a desktop host that accepts `--debug-port` for inspection. Release builds do not enable that port. Starting `kern.exe` with a Markdown path activates or adds a tab in the existing window. Ordinary CLI tools preserve human focus and automatically route online/offline; see the [Skill](skills/kern/SKILL.md) for version checks and staged proposals.

## Repository layout

| Location | Purpose |
| --- | --- |
| `cmd/kern/`, `cmd/kern-cli/`, `internal/` | Desktop and console entry points, with shared business logic |
| `frontend/src/`, `frontend/bindings/` | Frontend code and generated Wails bindings |
| `frontend/public/icons/`, `frontend/public/licenses/` | Brand SVGs and bundled font licenses |
| `skills/kern/` | English Agent Skill and Chinese reading reference |
| `guide/`, `integrations/` | Public documentation, README visuals and user integration scripts |
| `scripts/`, `Makefile` | Build, test, measurement and release commands |
| `frontend/dist/` | Intermediate frontend build, embedded into the GUI executable |
| `dist/`, `release/` | Generated executables and distribution packages; ignored by Git |
| `docs/`, `.scratch/kern-v1/` | Maintainer-local requirements, work items and isolated test records; not required to build a checkout |

## Preview and verify

```sh
npm --prefix frontend ci --include=dev
npm --prefix frontend run dev
```

Open <http://127.0.0.1:5173>. Browser preview uses memory; it does not save notes to disk. Its development-only scene menu uses `Ctrl+Shift+D` and is absent from release builds.

After a development desktop build, run the comprehensive checks:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/build.ps1 -Development
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/verify.ps1 -Desktop
```

These run Go tests/vet/module checks, frontend types/tests, release-script tests, Agent installation checks and real desktop/CLI/MCP regressions. GUI tests must run sequentially because a Windows user has one Kern desktop pipe. Each test uses isolated notes and settings; close your personal Kern window first.

With `KERN_NSIS` set and real packages in `release/`, `scripts/verify.ps1 -UpdatePackages` checks update discovery and download integrity using the development host. `scripts/verify.ps1 -UpdateInstall` builds two isolated versions of the current updater and exercises native install/restart, draft and proposal protection, CLI/MCP occupation, partial-copy failure and interrupted recovery. These fixtures do not imply that the published 0.2.0 has an updater. `scripts/test-integration.mjs` checks property/image/Agent interactions and four actual window sizes; it is included in `-Desktop`. Installation tests do not change the user's real installation identity or personal notes.

Useful individual commands include `npm --prefix frontend run typecheck`, `npm --prefix frontend test`, `go test ./...`, and `go vet ./...`. `node scripts/test-cli.mjs` checks the compiled offline entry; `node scripts/test-ipc.mjs` starts the GUI, CLI and second instance to verify routing and shutdown.

A standalone `npm --prefix frontend run build` produces a browser frontend. Use the desktop build script to produce executable desktop assets again before compiling the GUI.

## Performance checks

Use the [measurement rules](guide/BENCHMARKS.md#acceptance-rules) to distinguish functional checks, timing samples and budget evaluation. `scripts/measure-editor.mjs` requires the development host; `scripts/test-release.mjs` uses the release package. Neither collecting measurements nor printing a functional `PASS` implies that performance budgets passed. `scripts/check-performance.mjs` evaluates those budgets separately and exits nonzero when any measured sample exceeds its limit.

Native DPI/IME checks and machine-dependent budgets are not enforced by the tag workflow. Record the hardware, WebView2 version, actual monitor DPI and all samples when comparing runs.

## Package for Windows

`make build` produces only the two application executables. Calling it from WSL still invokes the same Windows PowerShell build script; installation, upgrade and uninstall checks are separate release verification steps. Packaging uses NSIS **3.13**. Run `scripts/install-nsis.ps1 -Destination PATH` to download and verify its portable compiler, set `KERN_NSIS` to the returned `makensis.exe` path, then run `make package`.

Public stable Releases contain only `Kern-<version>-windows-amd64-setup.exe` and the portable ZIP. Both include the desktop app, CLI, Apache-2.0 license and public Agent integration files. The checksum manifest stays inside CI. Repackaging clears previous outputs. Prereleases remain ZIP-only to avoid replacing stable installations. End users need Windows 10/11 x64 and WebView2, not Go, Node or NSIS.

- **Portable:** extract to a writable folder, run `kern.exe`, and keep `portable.flag` and adjacent `data/`.
- **Setup:** select English or Simplified Chinese, components and an installation folder. A Start menu entry is always created; the desktop shortcut is selected by default. Launch Kern from the completion page. Setup only installs or upgrades; it does not offer maintenance/uninstall actions. Existing MSI installations are migrated when installation is confirmed, keeping the original path and data.
- **Uninstall:** run the installed `uninstall.exe`, or use Windows/Geek's application list. Icons, version and uninstall commands are registered. Only installed files, shortcuts and registration are removed; notes, settings, `data/` and personal Agent skills remain. Running applications must be closed first; setup never terminates the editor. Silent deployment supports `/S /LANGUAGE=1033` or `/LANGUAGE=2052`. Optional `/D=FULL_PATH` must be last.
- **Before tagging (local L3 checks):** On a real Windows desktop, run the `scripts/verify.ps1 -Desktop` suite above and verify installation and update recovery. Reuse results when the relevant source, dependencies and build conditions match. `node scripts/test-release.mjs` checks portable startup. Run `scripts/test-installer.ps1 -Setup <setup-path> -Interactive` for bilingual setup, shortcuts and uninstall; supply `-OldMsi <path>` to check MSI migration. `scripts/test-update-install.ps1` exercises in-app upgrades and rollback. These scripts remain available locally, outside the tag workflow.

## Publish a tag

The [Windows Release workflow](.github/workflows/release.yml) runs on `v*` tag pushes and supports manual runs for existing tags. Accepted examples are `v0.1.0` and `v0.1.0-rc.1`; versions must fit the current version-field range `255.255.65535` and cannot contain `+build` metadata. The workflow resolves the tag to a commit and uses that same commit for both build and publication. Its version is injected into GUI, CLI/MCP, the About view, Windows resources and package names.

1. Commit source, workflows, scripts, public guides, skills, integrations, the license and lockfiles. Do not commit generated `dist/`, `release/` or test data.
2. Push the branch containing the workflow first, then push the tag separately:

   ```sh
   git push origin main
   git tag v0.1.0
   git push origin v0.1.0
   ```

3. The Windows job builds the production executables once (including TypeScript checking), runs frontend and Go unit tests, then packages and verifies the artifacts with `test-release.mjs --package-only`, `test-cli.mjs` and `test-mcp.mjs --offline-only`. Only stable releases need NSIS. CI does not launch a desktop, install WebView2, build an old MSI or exercise upgrades.
4. Only after success does the publish job upload the portable ZIP and stable-version setup EXE. Prereleases upload only ZIP and are marked accordingly. The Release stays a draft until the remote file list, sizes and SHA-256 digests match the verified local packages. For a new draft, use the release ID from GitHub's create response; for an existing draft, look up the exact tag in the authenticated list. Upload, verify and publish by that ID, keeping matching attachments on retry. If only the publish job failed and the build artifact has not expired, select **Re-run failed jobs** in the original run to reuse the same packages.
5. After confirming the new Release is public and complete, delete lower SemVer Releases and their attachments, keeping Git tags and source history. Publication is serialized across versions, and late older builds are rejected. Build, upload or verification failures preserve old Releases. If cleanup alone fails, rerun the publish job: it verifies the already-published packages and continues cleanup without overwriting them. Unrelated tags and unpublished drafts are excluded. GitHub's automatic Source code ZIP/TAR.GZ links cannot be removed through the attachment API.

To publish an existing tag with an updated **workflow**, push the workflow to the default branch, open **Actions → Windows Release → Run workflow**, select `main` and enter the existing tag. Application code, installer definitions, tests, publisher and Changelog all come from the same tagged commit. Nothing is overlaid from `main`. If a tagged program or script itself needs a fix, create a new version rather than moving the old tag. **Re-run failed jobs** keeps the original workflow.

Only the publish job receives `contents: write`, using `GITHUB_TOKEN`. No personal token is required. An organization may need to enable Actions and Release creation. Release descriptions come from [CHANGELOG.md](CHANGELOG.md): the matching version section takes priority, otherwise the tagged commit’s nonempty `Unreleased` section is used. The workflow validates this before building and reuses it when creating the Release. Packages are currently unsigned.

To reproduce a versioned build locally, pass `-Version 0.1.0` to `scripts/build.ps1` and then `scripts/package.ps1`.

## Maintain the Changelog

When requesting a Changelog update, the default comparison starts at the latest commit (HEAD) and includes staged, unstaged and untracked source changes. Entries accumulate in `Unreleased`, grouped by Added, Updated, Fixed and Improved; use Removed or Security when applicable. Keep previous entries, merge duplicates, and describe observable behavior rather than every changed file.

Preview the next Release body:

```sh
node scripts/changelog.mjs v0.1.0
```

Before committing a release, archive the pending entries with `node scripts/changelog.mjs --finalize v0.1.0` (use your intended tag). This leaves an empty `Unreleased` above the versioned section. The command refuses to overwrite an existing version. If publishing directly from `Unreleased`, archive that tag’s snapshot before collecting the next release’s changes. The workflow never commits these edits for you.

Performance methodology remains in the measurement guide, and current support details in the release guide; the README keeps a stable product introduction.

## License and changes

Kern uses [Apache-2.0](LICENSE). Keep changes focused, describe observable behavior, and record the checks you actually ran. For fixes affecting note content, verify preservation through the relevant real desktop or CLI/MCP entry. Documentation and visual-asset changes use link, data and rendering checks instead of unrelated business tests.
