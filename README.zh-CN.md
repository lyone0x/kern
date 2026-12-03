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

Windows、WSL 和同机 Linux 虚拟机中的 Agent 通过 HTTP MCP 访问 Windows 桌面中的授权笔记；关闭 Kern 即停止访问。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="guide/assets/agent-flow-zh-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="guide/assets/agent-flow-zh-light.svg">
  <img src="guide/assets/agent-flow-zh-light.svg" width="100%" alt="Agent 经 HTTP MCP 和 Windows 桌面访问授权 Markdown">
</picture>

## 快速上手

### 1. 安装

从 [Releases](https://github.com/lyone0x/kern/releases) 下载 Windows x64 安装包或便携 ZIP，打开 `kern.exe` 并添加笔记目录（需要 Windows 10/11 与 WebView2）。

### 2. 连接 Agent

打开右上角四格「空间总览」→「Agent 接入」，开启 MCP，选择 Agent 能访问的 Windows 地址，再复制配置到客户端。Windows 本机使用 `127.0.0.1`；WSL NAT 和虚拟机使用宿主机地址。

[Agent 接入指南](guide/AGENT_SETUP.md) 包含配置示例、WSL/虚拟机说明，以及 v0.4.0 旧 stdio 配置的迁移方法。

---

[参与贡献](CONTRIBUTING.md) · [问题反馈](https://github.com/lyone0x/kern/issues) · [Apache-2.0 License](LICENSE)
