# 让 Agent 使用 Kern

[English](AGENT_SETUP.en.md) | [简体中文](AGENT_SETUP.md)

Kern 当前支持 Windows 10/11 x64。先运行 EXE 安装器或解压便携 ZIP，启动 `kern.exe`，在侧边栏添加允许 Agent 使用的笔记目录。保持 `kern.exe` 与 `kern-cli.exe` 在同一目录。程序、Skill 和 MCP 各负责一件事：

| 方式 | Agent 如何知道怎样用 | 适合的客户端 |
| --- | --- | --- |
| Agent Skill + CLI | 客户端发现技能名称与描述，任务需要时加载英文 `SKILL.md`，用 shell 调用 `kern-cli.exe` | Codex、Claude Code、Pi 等支持技能和本地命令的 Agent |
| Stdio MCP | 客户端启动 `kern-cli.exe mcp`，发现文档及任务工具、参数和服务使用指引 | 支持本地 Stdio MCP 的客户端，包括没有 shell 工具的客户端 |

两种方式可以同时安装，权限和草稿保护相同。Skill 本身不包含程序，不会让任意聊天产品获得本地文件访问能力。MCP 也不需要另装 Kern 服务、API key 或监听网络端口。

## 安装 Skill

**已有便携包或 EXE 安装包（推荐）**：在安装目录打开 PowerShell，执行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\integrations\install-agent.ps1 -Agent codex
```

`-Agent` 可换成 `claude` 或 `pi`。脚本自动使用同一发行包的 CLI 和技能，离线可安装。执行策略只对该次 PowerShell 生效，不改系统策略。

**希望从 GitHub 安装**：先安装已发布的 Kern，填写下方实际 CLI 路径，按程序版本读取对应源码 tag。未发布的候选包请使用上面的包内离线安装方式。

```powershell
$kernCli = 'D:\Apps\Kern\kern-cli.exe'
$kernVersion = (& $kernCli --version | ConvertFrom-Json).data.version
if ($LASTEXITCODE -ne 0 -or !$kernVersion) { throw 'Cannot read Kern version' }
$kernTag = "v$kernVersion"
Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/lyone0x/kern/$kernTag/integrations/install-agent.ps1" -OutFile "$env:TEMP\kern-install-agent.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\kern-install-agent.ps1" -Agent codex -CliPath $kernCli -Ref $kernTag
```

也可用 `curl.exe -fL URL -o 文件名` 下载同一个脚本。脚本需要保存为文件后运行；从独立脚本安装时会从指定 Git ref 下载两份技能正文。没有 `-Ref` 时默认 `main`；发行版推荐固定 tag。源码仓库或发行包中运行时优先使用本地配套技能。需要明确指定离线来源时加 `-SourceRoot 'D:\Kern source'`。

安装位置：

| 参数 | 默认用户技能目录 |
| --- | --- |
| `-Agent codex` | `%USERPROFILE%\.agents\skills\kern\` |
| `-Agent claude` | `%USERPROFILE%\.claude\skills\kern\` |
| `-Agent pi` | `%USERPROFILE%\.pi\agent\skills\kern\` |
| `-Agent custom -SkillsDir 'D:\Agent\skills'` | `D:\Agent\skills\kern\` |

`-SkillsDir` 也能覆盖前三者的默认位置，适合自定义配置或项目级安装。它是 **skills 父目录**，脚本在其中创建 `kern/`。

脚本先验证 `kern-cli.exe --version`，再安装英文 `SKILL.md`、供人阅读的 `SKILL.zn.md`，以及记录本机 CLI 绝对路径的 `references/kern-location.json`。相同安装重复执行无变化；更新已有内容或移动 Kern 后需要加 `-Force`，旧技能会备份为 ZIP，额外自定义文件保留。它不修改 PATH、Agent 配置、笔记授权或笔记内容。

安装后重启/刷新 Agent 的技能目录，再说：

> 使用 Kern 技能，列出我已经授权的工作区，然后查找项目计划；先不要修改内容。

Codex 可显式提及 `$kern`，Claude Code 可用 `/kern`，Pi 可执行 `/reload` 后用 `/skill:kern`。自动发现不保证每次自动选择；明确说“使用 Kern”最直接。仅把技能留在 Kern 程序目录不会自动安装到 Agent。客户端不支持技能发现时，可要求它读取英文文件，但仍需具备 shell 或 MCP 执行能力。

## 安装 MCP

MCP 的入口始终是 `kern-cli.exe`，参数只有 `mcp`。使用安装脚本打印的实际路径，运行客户端自己的注册命令即可；Skill 不是 MCP 的前置依赖。

```powershell
# Codex CLI / IDE 共用 MCP 配置
codex mcp add kern -- 'D:\Apps\Kern\kern-cli.exe' mcp
codex mcp list

# Claude Code：当前用户范围
claude mcp add --transport stdio --scope user kern -- 'D:\Apps\Kern\kern-cli.exe' mcp
claude mcp get kern

# Pi（支持原生 MCP 的版本）
pi mcp add kern -- 'D:\Apps\Kern\kern-cli.exe' mcp
pi mcp list
```

每次只运行自己客户端对应的一组。若已有 `kern` 服务，先检查其路径；通过客户端管理它的更新或删除。安装脚本只显示注册命令，不直接覆写客户端设置。客户端随后可能要求确认启用本地工具；按其正常流程完成并重启/刷新。

Claude Desktop、Cursor 等接受 `mcpServers` JSON 的客户端可合入以下条目，保留其他已有配置：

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

Codex 的原生配置是 TOML，不使用上面的 JSON：

```toml
[mcp_servers.kern]
command = 'D:\Apps\Kern\kern-cli.exe'
args = ["mcp"]
```

不想手工转义路径时，让脚本生成本机配置；该模式不安装技能或写客户端配置：

```powershell
# 输出 Codex TOML
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\integrations\install-agent.ps1 -Agent codex -CliPath 'D:\Apps\Kern\kern-cli.exe' -PrintMcpConfig

# 输出通用 mcpServers JSON
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\integrations\install-agent.ps1 -Agent custom -CliPath 'D:\Apps\Kern\kern-cli.exe' -PrintMcpConfig
```

`command` 是单个 exe 路径，不是 PowerShell 命令串。MCP 客户端负责启动和管理进程；不要先手工在终端运行一个 `mcp` 进程再等待客户端来连接。纯网页/云端 Agent 若不能启动本机进程，不能直接使用这个 Stdio 入口；本发行版不提供远程 HTTP MCP。WSL、SSH 远程端与原生 Windows 的路径及进程调用也不能直接混用，本安装脚本面向原生 Windows Agent。

## 检查是否接通

1. 客户端应能发现文档工具 `workspace_info`、`list_files`、`search`、`doc_outline`、`doc_read`、`doc_create`、`doc_patch_section`、`doc_update_frontmatter`、`doc_open_in_ui`，以及任务工具 `task_create`、`task_rename`、`task_list`、`task_end`。
2. 请求 Agent 调用 `workspace_info`。桌面运行时返回 `online`，正常关闭后返回 `offline`；桌面无需始终打开，只有界面定位需要它。
3. 检查 `allowedRoots`，再选择其中一份笔记读大纲。空列表表示尚未授权，去 Kern 添加目录。安装 Skill/MCP 不会自动扩大授权。
4. Agent 为本次目标自动创建命名任务，相关调用携带同一 `task_id`，工作结束时调用 `task_end`。CLI 对应 `task create --name 名称`、后续调用的 `--task-id ID` 和 `task end --task-id ID`；旧调用省略 ID 时归入未分组操作。Kern 右上角空间入口显示实际调用活动，点击查看任务，原编辑现场保持。
5. 修改前读取最新版本。`applied` 才表示写盘，`staged` 表示等待人类审阅，任务结束也不会自动接受建议。不要把客户端断连或取消当作“肯定没有修改”，先重读验证。
6. 任务、写入暂停和待审阅建议会恢复。空间总览的“任务历史”可查看归档任务；归档只收起入口，不删除笔记。最近结束或归档的任务最多保留50项，活动与快照也有上限；有待处理建议的任务不会被静默淘汰。接受后仍需保存，异常退出前未保存的建议会重新等待审阅。恢复失败保留错误入口，可修复数据后“重试恢复”。

如果桌面与 CLI 看到不同笔记，先核对是否用了不同安装目录或便携 `data/`，并排除测试用环境变量；不要通过复制配置绕过保护。使用便携版后移动整个目录，需要重新安装技能（`-Force`）并更新 MCP 的绝对路径。

## 更新与移除

- 更新 Kern 后，在新发行目录重新运行脚本；技能内容变化或路径变化时用 `-Force`。
- 移除技能只需删除对应 Agent 技能目录中的 `kern/`；需要时保留或清理旁边的 `kern-backup-*.zip`。这不删除 Kern 或笔记。
- 移除 MCP 使用对应客户端的服务管理入口；Codex 是 `codex mcp remove kern`，Claude Code 是 `claude mcp remove --scope user kern`，Pi 是 `pi mcp remove kern`。
- 运行 `uninstall.exe` 不触碰 Agent 的个人配置；卸载 Kern 后按上面步骤移除失效接入。

技能与客户端约定参考：[Agent Skills](https://agentskills.io/specification)、[Codex Skills](https://developers.openai.com/codex/skills)、[Codex MCP](https://developers.openai.com/codex/mcp)、[Claude Code Skills](https://code.claude.com/docs/en/skills)、[Claude Code MCP](https://code.claude.com/docs/en/mcp)。客户端版本可能改变入口，以其当前帮助为准。
