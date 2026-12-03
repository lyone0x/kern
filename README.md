<p align="center">
  <img src="frontend/public/icons/kern-full.svg" width="48" height="48" alt="Kern logo">
</p>
<h1 align="center">Kern</h1>
<p align="center">
  <a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a>
</p>
<p align="center">A local-first Markdown editor for Windows, built for you and your agents.</p>
<p align="center">
  <a href="#1-install">Download</a> ·
  <a href="#2-cli--skill">Agent setup</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="guide/assets/workspace-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="guide/assets/workspace-light.png">
  <img src="guide/assets/workspace-light.png" width="100%" alt="Kern desktop with note folders, document tabs and an outline">
</picture>

## Features

- **All your folders, together.** Open multiple note folders and standalone files in one window. Notes stay plain Markdown, without hidden configuration folders.
- **Preview and source.** Edit tables, tasks, code, math and diagrams directly in preview. Large documents open in a responsive source view.
- **Agents without interruptions.** Let agents organize sections while you write. Drafts stay protected; review changes or roll them back in Agent space.
- **A focused desktop.** Light and dark themes, manual saving and external-change protection. Close the window to exit completely.

## Working with agents

Agents on Windows, WSL and a local Linux VM use HTTP MCP to access authorized notes through the running Windows desktop.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="guide/assets/agent-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="guide/assets/agent-flow-light.svg">
  <img src="guide/assets/agent-flow-light.svg" width="100%" alt="Agents reach authorized Markdown through HTTP MCP and the running Windows desktop">
</picture>

## Quick start

### 1. Install

Download the Windows x64 installer or portable ZIP from [Releases](https://github.com/lyone0x/kern/releases), open `kern.exe`, and add your notes folder (Windows 10/11 with WebView2).

### 2. Connect an agent

Open the four-square space overview → Agent connection, enable MCP, select a Windows address reachable by your agent, and copy the configuration into its client. Use `127.0.0.1` on Windows; WSL NAT and VMs use a host address.

The [Agent setup guide](guide/AGENT_SETUP.en.md) covers configuration, WSL/VM networking and migration from v0.4.0 stdio entries.

---

[Contribute](CONTRIBUTING.en.md) · [Report an issue](https://github.com/lyone0x/kern/issues) · [Apache-2.0 License](LICENSE)
