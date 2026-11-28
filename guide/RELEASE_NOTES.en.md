# Kern release guide

[English](RELEASE_NOTES.en.md) | [简体中文](RELEASE_NOTES.md)

The first public version of Kern targets Windows 10/11 x64 and requires Microsoft Edge WebView2 Runtime. The desktop interface currently uses Chinese; the Agent Skill, MCP tool descriptions, and setup guide are available in English.

## Included

- Multiple workspace folders, tabs and session restore; editable preview/source modes, autosave and external-change conflict protection.
- GFM tables and tasks, math, Mermaid, local image assets, quick open and full-text search.
- Companion `kern-cli.exe` and Stdio MCP: section-level edits, staged Agent proposals, separate observation space, pause and version-checked rollback.

## Install and connect

Extract the portable ZIP and run `kern.exe`. Keep `portable.flag`; configuration is created in the adjacent `data/` directory. Stable versions provide an EXE installer with English/Simplified Chinese, a folder selector, a Start menu entry and an optional desktop shortcut enabled by default. Launch Kern from the completion page. Setup only installs/upgrades; uninstall with the installed `uninstall.exe` or the system application list. Notes, settings and personal Agent skills are kept. Existing MSI installations migrate with their original folder and data. Markdown “Open with” registration leaves the default application unchanged. Download either the setup EXE or portable ZIP; both include the desktop app, CLI, license and Agent integration files.

Follow [Agent setup](AGENT_SETUP.en.md) to install the Skill or connect MCP. The bundled `integrations/install-agent.ps1` supports Codex, Claude Code and Pi. `skills/kern/SKILL.md` is the active English skill; `SKILL.zn.md` is a Chinese reading reference.

## Current scope

- Startup, WebView2 memory and standalone CLI latency are ongoing optimization work. Some recorded samples remain above the product budgets.
- Native 100%, 125% and 150% DPI checks, and validation of individual Windows IME candidate windows, remain pending. Native 200% scaling has been checked.
- YAML/TOML frontmatter documents stay in source mode to preserve their original text.
- Undo history across tabs/modes and precise cross-mode position mapping are not complete.
- Markdown file drag-to-open, offline `doc open --launch`, and continuous Agent progress reporting are not implemented. Use file open, start the GUI before requesting UI review, and inspect the completed-operation history respectively.
- The application is not code-signed.

Functional tests run before automated release uploads. Hardware-specific performance and manual visual checks are separate from CI; passing the release workflow does not mean every v1.0 target has been met.

Kern is licensed under [Apache-2.0](../LICENSE).
