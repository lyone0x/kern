# Kern 发行说明

[English](https://github.com/lyone0x/kern/blob/main/guide/RELEASE_NOTES.en.md) | [简体中文](https://github.com/lyone0x/kern/blob/main/guide/RELEASE_NOTES.md)

Kern 首个公开版本，面向 Windows 10/11 x64，需要 Microsoft Edge WebView2 Runtime。

- 多目录工作区、标签与会话恢复，预览 / 源码编辑、自动保存和外部修改冲突保护。
- GFM 表格、任务列表、数学公式、Mermaid、同目录图片资源，快速打开与全文搜索。
- 配套 `kern-cli.exe` 和 Stdio MCP；章节级操作、Agent 暂存建议、双空间观察、暂停及按版本撤回。

使用便携版时解压 ZIP 后运行 `kern.exe`，保留 `portable.flag`，配置存于旁边的 `data/`。正式版提供 EXE 安装器，支持中文/英文，安装目录选择、开始菜单入口和默认勾选的桌面快捷方式；完成后可启动 Kern。安装器只安装/升级，卸载使用安装目录的 `uninstall.exe` 或系统卸载列表。卸载保留笔记、设置和个人 Agent 技能。已有 MSI 可直接迁移，保留原路径与数据。仅添加 Markdown 的“打开方式”，不替换默认应用。Agent 接入见 ZIP / 安装目录的 `guide/AGENT_SETUP.md`；运行 `integrations/install-agent.ps1` 可将 `skills/kern/SKILL.md` 安装到 Codex、Claude Code 或 Pi。`SKILL.zn.md` 是中文阅读参考，正式技能为英文。MCP 可通过客户端自己的注册命令接入。只需下载安装 EXE 或便携 ZIP 其中一个，两者都包含桌面程序、CLI、许可证和 Agent 接入文件。

已知限制：部分启动、内存和独立 CLI 耗时尚未达到产品性能目标；原生 100% / 125% / 150% DPI 和逐款 Windows 输入法候选窗尚待人工验收。带 YAML / TOML 元数据的文档使用源码模式保护原文。跨标签、跨模式撤销历史和精确跨模式位置映射尚未完成；普通 Markdown 文件拖入打开、离线 `doc open --launch` 自动拉起窗口及连续的 Agent 处理中进度流尚未实现，可分别使用文件打开入口、先启动 GUI 和已完成操作流。程序未作代码签名。

公开接入说明与发行范围位于 `guide/`，开发规范与本机详细验收记录保留在本地 `docs/`，不随发行包分发。构建流程通过功能测试才上传；硬件性能指标与人工视觉检查不由 CI 替代。


Kern 使用 [Apache-2.0](https://github.com/lyone0x/kern/blob/main/LICENSE) 许可证。
