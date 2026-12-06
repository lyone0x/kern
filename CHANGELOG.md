# Changelog

## [Unreleased]

## [0.5.1]

### Fixed

- Align MCP section `replace` with section reads: replace the heading and its complete subtree, preventing duplicated headings and child sections when editing a returned section. Replacement content must include a heading at the target level; v0.5.0 body-only callers must switch to `replace_body`.

### Added

- Add `rename` for title-only MCP edits while preserving body bytes, heading level and child sections. Applied section patches return the updated section ID, range and version; staged proposals distinguish their proposed section from disk state.

### Improved

- Accept either bound for MCP line reads and clamp an oversized end to EOF. Invalid starts or reversed bounds return the document length with a recovery hint.
- Include selected and page line ranges, total lines and an explicit complete-selection flag in bounded reads, with updated tool and skill guidance for safe pagination and narrow verification.

## [0.5.0]

### Added

- Built-in MCP Streamable HTTP for agents on Windows, WSL and local Linux virtual machines, enabled from the existing space overview with copyable connection settings.
- Persistent connection port and access token, token reset, and clear port-conflict feedback.

### Updated

- Ship a single `kern.exe`. Replace v0.4.0 stdio client entries with the HTTP URL and Bearer token copied from Kern; agent access now requires the desktop window to remain open.
- Preserve desktop single-instance file forwarding independently of the MCP switch through Wails, with the same workspace authorization, draft protection and task recovery.
- Simplify English and Chinese agent setup guides and the optional Kern skill around the HTTP connection.

### Improved

- Bound document reads and file/search results with explicit truncation and continuation information, preserving UTF-8 text across pages.
- Stop accepting MCP work during shutdown, release network listeners within the grace period, and wait for in-progress file commits before exiting.

### Removed

- Retire `kern-cli.exe`, stdio MCP, offline agent execution, the Agent Named Pipe transport and the automatic skill installation script. Upgrades remove obsolete program entry files while retaining recovery support for older installation manifests.

### Security

- Authenticate MCP requests with a randomly generated 32-byte Bearer token and constant-time verification, validate current local Host addresses and HTTP Origins, and keep health responses free of workspace or system details.

## [0.4.0]

### Fixed

- Publish new GitHub release drafts using the ID returned at creation instead of relying on immediate visibility in release listings.
- Prevent false failures in local desktop checks when search indexing refreshes between observations or a file check briefly defers an update.

### Improved

- Build Windows release packages once per tag and verify them with unit tests and offline CLI/MCP checks. Interactive desktop, installer and rollback validation runs locally before tagging rather than blocking publication in CI.

## [0.3.1]

### Fixed

- Keep keyboard focus on the latest image or menu trigger when compact popovers are opened and closed rapidly; an older deferred close can no longer steal focus from a newer interaction.

## [0.3.0]

### Added

- Foldable YAML/TOML document properties in editable preview, preserving untouched source formatting, comments, BOM and line endings; local syntax errors remain editable.
- Context menus for editing, formatting and inserting images, links, tables, code, math, separators, paragraphs and document properties, with shared undo and clipboard protection.
- A single space overview for editing and named Agent tasks, with actual call activity, task-specific document histories and compatible CLI/MCP task commands.
- Per-task and global write pauses, task archiving and bounded recovery of task history and pending proposals; accepted but unsaved proposals remain recoverable and version checked.
- Stable-release checks and verified downloads from the public repository, with optional background checks, download cancellation and manual ZIP updates for portable copies.
- User-confirmed installed updates that protect drafts and Agent state, preserve installation choices, reopen the new version and recover the previous version after an incomplete installation.

### Updated

- Use “editing space” consistently, simplify the sidebar and outline empty state, and center the open-file action.
- Compress crowded document tabs to icons, show the close button only on the selected compact tab, and keep filenames, unsaved markers and keyboard/wheel access available.
- Use one hidden-item preference for the tree, quick open, full-text search and CLI/MCP discovery. Ordinary folders remain visible; explicitly opened documents and loaded images keep working.
- Store newly imported images in `.assets/` without moving existing assets; selecting an image exposes its authorized path for viewing and copying.
- Document task grouping, proposal recovery, write pauses and application updates in the bilingual public guides and Agent instructions.

### Fixed

- Preserve directional selections, embedded-editor history and editing focus when navigating spaces; keep close-confirmation keyboard handling and narrow-window task controls usable.
- Prevent delayed clipboard results and image uploads from overwriting later input or moving content into a different document.
- Synchronize concurrent Agent history access and preserve failed or interrupted outcomes instead of reporting successful calls.
- Recheck drafts and external conflicts before exiting for an update, keep MCP stdout valid while an installation is reserved, and support installation paths containing spaces.
- Preserve optional component choices on EXE upgrades while keeping defaults for first-time migration from older MSI packages.
- Make installer verification independent of Windows confirmation-button language, including cancellation and failure cleanup.
- Read shortcut targets and icons through the Unicode Windows interface so Chinese installation paths pass verification on English Windows; retain exact path diagnostics and reject incorrect shortcuts.
- Apply corrected native installer verification and publishing tools during manual release recovery while keeping application source, installer definitions and release notes pinned to the original tag.
- Find draft Releases through the authenticated list and verify them by ID so completed uploads can be published; resume matching draft attachments without uploading them again.

### Improved

- Make the source editor editable before loading its Markdown grammar; defer body-insertion commands until the selected context has been parsed.
- Discover directories through bounded, cancellable background scans with Windows hidden-attribute notifications and explicit limits; keep exact watches for open documents and loaded images.
- Add real desktop cross-feature checks, update download and installation recovery checks, production test-hook isolation, and package verification to the release workflow, including single-byte package tampering, a new version that exits before readiness, and restarted-process integrity checks.

## [0.2.0]

### Updated

- Replace the MSI download with a Windows EXE installer and portable ZIP; both include the desktop app, CLI, license and Agent setup.
- Provide English and Simplified Chinese setup, Start menu and desktop shortcuts, and an independent `uninstall.exe` in the installation directory.
- Migrate older MSI installations without duplicate application entries, preserving the installation folder, notes and settings.
- Keep only the latest published version by deleting older Releases and their attachments after the replacement is verified; preserve Git tags and source history.

### Fixed

- Show clear installation progress, completion and launch controls; keep test identities out of the visible product name.
- Display Kern icons in setup, uninstall, shortcuts and the Windows application list used by uninstall tools.
- Protect running editors from replacement, reject downgrades, and preserve notes and settings when uninstalling.
- Allow manual release recovery for existing version tags, using the same tagged commit for builds, artifacts and release notes.
- Use canonical Windows CI temporary paths to prevent short-name aliases from breaking authorization and workspace regression tests.
- Preserve LF line endings during Windows release checkout so unchanged Go dependency checksums pass the tidy check.
- Isolate Windows PowerShell test modules from PowerShell Core so Agent backup and package extraction checks use compatible .NET APIs.

## [0.1.0]

### Added

- Windows desktop Markdown editor with editable preview and source modes, light/dark themes, resizable sidebars and saved reading preferences.
- Multiple workspace folders, standalone document tabs, session restore, inline file management and recycle-bin deletion.
- Atomic saves, autosave, external-change protection, UTF-8 BOM and line-ending preservation, and source-mode protection for frontmatter.
- Tables, tasks, code blocks, math, Mermaid, cleaned rich-text paste and local image imports stored beside each document.
- Cross-folder quick open and full-text search, document outline navigation, and in-document find and replace.
- Section-level CLI and Stdio MCP tools with workspace authorization, version checks, online desktop routing and offline execution.
- Agent proposals for unsaved documents, a separate observation space, pause controls and version-checked rollback.
- Portable ZIP and per-user MSI distributions, tag-triggered GitHub Releases, Skill installation for Codex/Claude Code/Pi, and Apache-2.0 licensing.
- English and Chinese user guides, measured performance baselines, and a Changelog shared with the release workflow.

### Updated

- Use the current K logo with dedicated full-size and small-size assets; keep historical prototypes separate from active source.
- Make the README an English-first product entry with a separate Chinese page, simple language links, desktop screenshots and theme-aware diagrams.
- Organize quick start into installation, CLI/Skill and MCP steps; move benchmarks and technical detail into guides and use a compact contribution/license footer.
- Include the project license and both English/Chinese setup guides in distributions, with a separate license asset for executable downloads.

### Fixed

- Reopening a saved document reuses its existing tab and preserves pending human edits.
- Save commit and retry paths recheck external file changes before replacement, avoiding an overwrite based on an outdated version.
- Canceled native save dialogs preserve unsaved content without reporting a save failure.
- Search popover transitions preserve the new focus; delayed search jumps cannot take focus after leaving a document.
- Large documents switch to source mode after saving, while text entered during the save remains in the draft.
- Image imports preserve document ownership across tab switches and prevent temporary image references from being saved or restored by undo.
- Mermaid diagrams load in the WebView2 desktop host; sidebar resizing follows the final pointer position.
- MCP cancellation propagates to desktop dispatch before uncommitted writes; subsequent calls remain usable.
- MSI uninstall removes installed files from custom directories while preserving notes, application data and personal Agent configuration.

### Improved

- Deliver early full-text matches without waiting for the entire scan; canceled queries cannot replace newer results.
- Load editors on demand and defer large-file syntax work so immediate typing and undo remain responsive.
- Restore sessions and editor views with safeguards for late reads, file moves, external refreshes and composition input.
- Verify distribution payloads, version resources, checksums and real desktop/CLI/MCP entry points before automated publishing.
