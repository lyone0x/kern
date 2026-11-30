<p align="center">
  <img src="frontend/public/icons/kern-full.svg" width="48" height="48" alt="Kern 标识">
</p>
<h1 align="center">Kern</h1>
<p align="center">
  <a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a>
</p>
<p align="center">为你与 Agent 打造的本地 Markdown 编辑器</p>
<p align="center">
  <a href="#1-安装">下载</a> ·
  <a href="#2-cli--skill">Agent 接入</a> ·
  <a href="CHANGELOG.md">变更记录</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="guide/assets/workspace-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="guide/assets/workspace-light.png">
  <img src="guide/assets/workspace-light.png" width="100%" alt="Kern 桌面中的笔记目录、文档标签与大纲">
</picture>

## 核心特性

- **多个目录，同屏管理。** 同时打开多个笔记目录和外部单文件，笔记保持普通 Markdown，不生成隐藏配置文件夹。
- **预览与源码，随手切换。** 直接编辑表格、任务、代码、公式与图表；超大文档自动使用流畅的源码视图。
- **Agent 协作，不打断写作。** Agent 按章节整理文档，保留你的草稿与焦点；随时进入 Agent 空间查看或撤回修改。
- **专注的桌面工具。** 纯平浅深双主题、手动保存、未保存关闭确认与外部修改保护，关闭窗口即彻底退出。

## Agent 协作

CLI 与 MCP 通过运行中的桌面或独立的无头内核，访问已授权的本地 Markdown 目录。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="guide/assets/agent-flow-zh-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="guide/assets/agent-flow-zh-light.svg">
  <img src="guide/assets/agent-flow-zh-light.svg" width="100%" alt="Agent 经 CLI 或 MCP，通过在线桌面或无头内核操作本地 Markdown">
</picture>

## 快速上手

### 1. 安装

从 [Releases](https://github.com/lyone0x/kern/releases) 下载 Windows x64 安装包或便携 ZIP，打开 `kern.exe` 并添加笔记目录（需要 Windows 10/11 与 WebView2）。

### 2. CLI + Skill

在安装目录打开 PowerShell 执行，随后刷新 Agent：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\integrations\install-agent.ps1 -Agent codex
.\kern-cli.exe cli workspace info --json
```

### 3. Stdio MCP

也可直接配置 MCP，将 `command` 替换为本机 CLI 的绝对路径：

```json
{
  "mcpServers": {
    "kern": {
      "command": "D:\\Apps\\Kern\\kern-cli.exe",
      "args": ["mcp"]
    }
  }
}
```

各客户端配置见 [Agent 接入指南](guide/AGENT_SETUP.md)。

---

[参与贡献](CONTRIBUTING.md) · [问题反馈](https://github.com/lyone0x/kern/issues) · [Apache-2.0 License](LICENSE)
