# Kern release guide

[English](RELEASE_NOTES.en.md) | [简体中文](RELEASE_NOTES.md)

Kern supports Windows 10/11 x64 and requires Microsoft Edge WebView2 Runtime. The desktop interface uses Chinese; setup supports English and Simplified Chinese, and the Agent Skill, MCP instructions and setup guide are available in English. Version-specific changes are listed in the [Changelog](https://github.com/lyone0x/kern/blob/main/CHANGELOG.md).

## Included

- Multiple workspace folders, tabs and session restore, editable preview/source modes, manual saving with `Ctrl+S` and external-change protection. Closing a modified document prompts you to save. Crowded tabs shrink to icons; only the selected compact tab shows a close button, and full names remain available.
- Foldable YAML/TOML properties with editable source text. Editing the body preserves untouched property formatting; invalid properties show a local message without locking the whole document into source mode.
- Tables, tasks, math, Mermaid, image import and context-menu editing/insertion. New images go in `.assets/`; existing image locations stay unchanged. Select an image to view or copy its path.
- A single “显示隐藏项” (Show hidden items) preference for the file tree, quick open and full-text search. Ordinary folders remain visible even when empty; explicitly opened documents remain searchable.
- Named Agent task spaces, actual tool-call activity, per-task/global write pauses, task history and recoverable proposals. Switching spaces preserves the editing view. Accepting a proposal changes the draft; saving writes it to disk. Tasks organize operations, not separate copies of notes or external chat histories.
- Companion `kern-cli.exe` and Stdio MCP with shared workspace authorization, version checks, online/offline routing and compatible ungrouped calls.

## Install and connect

Download either the setup EXE or portable ZIP from [Releases](https://github.com/lyone0x/kern/releases/latest). Both include the desktop app, CLI, license and Agent integration files.

**Setup:** choose a language, components and installation folder. A Start menu entry is always created; the optional desktop shortcut is selected by default. Existing EXE upgrades preserve recorded choices; older MSI installations migrate with their original folder and data. Setup only installs or upgrades. Uninstall through the installed `uninstall.exe` or the system application list; notes, settings and personal Agent skills remain. Markdown “Open with” registration leaves the default application unchanged.

**Portable:** extract the ZIP to a writable folder and run `kern.exe`. Keep `portable.flag` and the adjacent `data/` directory. Do not place this installation in a source checkout's disposable `dist/` directory.

Follow [Agent setup](AGENT_SETUP.en.md) to install the Skill or connect MCP. The bundled `integrations/install-agent.ps1` supports Codex, Claude Code and Pi. `skills/kern/SKILL.md` is the active English skill; `SKILL.zn.md` is a Chinese reading reference.

## Update Kern

Kern 0.2.0 has no updater. Install the first version with update support manually; subsequent installed versions can use the following flow:

1. Open the logo's About menu and select “检查更新” (Check for updates). Background stable-release checks run at most once every 24 hours by default and can be disabled there.
2. When a new version is available, click the blue “↓ 更新” in the lower-right status bar to download it. A progress ring shows how much has arrived. Kern checks its source, size, SHA-256 and file type; a failed or canceled download can be retried. A normal source commit or prerelease is not offered as a stable update.
3. Once an installed copy verifies its update, the status pill becomes a blue “重启” (Restart) button with a circular arrow. Click it to resolve drafts or cancel and stay in the editor. “重启并更新” in About uses the same flow. Save errors and unresolved conflicts stop the update. Close clients using Kern's CLI/MCP session if prompted; Kern does not terminate them.
4. The new version reopens the saved document session. Task pauses and pending proposals survive; proposals are checked against the current disk version before acceptance. An incomplete installation preserves or restores the previous version.

Portable copies download a ZIP for manual replacement. Close Kern and its CLI/MCP clients, keep your `data/` and notes, then replace the application files. Do not use the setup EXE to replace a portable installation. After either kind of upgrade, refresh an installed Agent Skill from the new distribution as described in the setup guide; personal Agent configuration is not rewritten automatically.

## Current limits

- Startup, memory including WebView2, and standalone CLI latency remain above some product budgets. Performance results and collection rules are in the [benchmark guide](BENCHMARKS.md).
- Native 100%, 125% and 150% DPI checks and individual Windows IME candidate-window checks remain pending. Native 200% scaling has been checked; simulated composition tests do not cover every IME.
- Undo across tabs/modes and precise cross-mode position mapping are incomplete. Large files still use source mode under the separate size/line-count policy.
- Markdown file drag-to-open and offline `doc open --launch` are not implemented. Use the file-open action and start the GUI before requesting UI review.
- Activity represents requests Kern receives, not an external Agent's thinking or other tools. Write pauses only control Kern writes.
- Packages are not code-signed. Download integrity checks do not constitute a Windows signature. Physical power loss and disk hardware failure are not covered by the controlled update-interruption tests.

Functional checks run before automated release uploads. Hardware-specific performance and manual visual checks are separate from CI; a successful workflow does not mean every v1.0 target has been met.

Kern is licensed under [Apache-2.0](../LICENSE).
