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

Useful individual commands include `npm --prefix frontend run typecheck`, `npm --prefix frontend test`, `go test ./...`, and `go vet ./...`. `node scripts/test-cli.mjs` checks the compiled offline entry; `node scripts/test-ipc.mjs` starts the GUI, CLI and second instance to verify routing and shutdown.

A standalone `npm --prefix frontend run build` produces a browser frontend. Use the desktop build script to produce executable desktop assets again before compiling the GUI.

## Performance checks

Use the [measurement rules](guide/BENCHMARKS.md#acceptance-rules) to distinguish functional checks, timing samples and budget evaluation. `scripts/measure-editor.mjs` requires the development host; `scripts/test-release.mjs` uses the release package. Neither collecting measurements nor printing a functional `PASS` implies that performance budgets passed. `scripts/check-performance.mjs` evaluates those budgets separately and exits nonzero when any measured sample exceeds its limit.

Native DPI/IME checks and machine-dependent budgets are not enforced by the tag workflow. Record the hardware, WebView2 version, actual monitor DPI and all samples when comparing runs.

## Package for Windows

`make build` produces only the two executables. To package them, install WiX Toolset **3.14.1** on the packaging machine and put `candle.exe` / `light.exe` on PATH, or set `KERN_WIX_BIN` to their directory. Then run `make package`.

`release/` contains standalone executables, a portable ZIP, a per-user MSI for stable versions, the Apache-2.0 license, and SHA-256 checksums. Repackaging removes previous outputs. Prereleases omit MSI because Windows Installer cannot distinguish an RC from its final version using the three-part numeric product version. Packages include the project license and public English/Chinese setup and release guides. No developer documentation or private application state is bundled.

The GUI embeds seven icon sizes and a Per-Monitor V2 manifest. End users need Windows 10/11 x64 and WebView2, not Go, Node or WiX.

- **Portable:** extract to a writable directory and keep `portable.flag`; configuration lives in adjacent `data/`.
- **MSI:** installs for the current user. It offers Kern in “Open with” without changing the default application. `ADDLOCAL=Core` skips file association registration. Uninstall removes installed files and Kern registration while preserving notes, application data and separately installed Agent configuration.
- **Verify:** `node scripts/test-release.mjs --package-only` checks exact ZIP/MSI payloads, hashes, resources and bundled Agent installation. Without that flag it also starts the release GUI/CLI and records performance. The opt-in `scripts/test-installer.ps1 -Msi PATH` performs a real install/uninstall in an isolated directory and refuses to run over an existing Kern installation.

## Publish a tag

The [Windows Release workflow](.github/workflows/release.yml) runs on `v*` tag pushes and supports manual runs for existing tags. Accepted examples are `v0.1.0` and `v0.1.0-rc.1`; versions must fit the Windows MSI range `255.255.65535` and cannot contain `+build` metadata. The workflow resolves the tag to a commit and uses that same commit for both build and publication. Its version is injected into GUI, CLI/MCP, the About view, Windows resources and package names.

1. Commit source, workflows, scripts, public guides, skills, integrations, the license and lockfiles. Do not commit generated `dist/`, `release/` or test data.
2. Push the branch containing the workflow first, then push the tag separately:

   ```sh
   git push origin main
   git tag v0.1.0
   git push origin v0.1.0
   ```

3. The Windows job builds a development host, runs static/unit/desktop regressions, builds release executables, packages and verifies them.
4. Only after success does the publish job upload the executables, ZIP, applicable MSI, the license and checksums. It keeps the Release in draft until every asset uploads. Prereleases are marked accordingly; a published tag is not overwritten.

If a tag exists but no Actions run was created, ensure the default branch contains this workflow, then open **Actions → Windows Release → Run workflow**. Select `main` and enter the existing tag, such as `v0.1.0`. The manual run builds that tag's source and Changelog, even if `main` has moved forward. Do not delete or move the tag. Existing failed runs can use **Re-run failed jobs**; published Releases remain protected from replacement. A successful tag push does not confirm that a workflow ran; check its Actions record.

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
