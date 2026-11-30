# Kern 技能中文参考

本文件是 `SKILL.md` 的中文阅读版。Agent 正式加载英文 `SKILL.md`；本文件不声明技能 frontmatter，避免重复注册。安装与 MCP 客户端配置见发行包中的 `guide/AGENT_SETUP.md`。

## 开始使用

1. 已连接 Kern MCP 时优先使用 MCP；否则使用 `kern-cli.exe`。技能目录若有 `references/kern-location.json`，先读取其中的 `executable` 绝对路径；没有则从 PATH 定位或向用户确认。CLI 与配套 `kern.exe` 放在同一目录，便携版的 `data/` 一起保留。
2. 先调用 `workspace_info`，或 `kern-cli.exe cli workspace info --json`。只在返回的 `allowedRoots` 内工作；为空时请用户在 Kern 添加所需目录。安装 Skill 不会自动授权笔记目录。
3. 按用户本次目标自动创建命名任务：MCP `task_create {name}` 或 `cli task create --name 名称 --json`。保留返回的 `id`，后续相关读、搜、写都携带 `task_id` / `--task-id ID`，跨调用或协议复用同一 ID，不按客户端或单次命令拆空间。用 `task_list` 找回 ID，`task_rename` 修改名称。
4. 列文件或搜索定位目标，再取大纲和需要的章节。原样使用返回的 `section_id` 和 `version`。在线、离线读取和搜索均使用**磁盘内容**，不返回人类未保存草稿。
5. 用最新版本提交尽可能小的修改，检查结果并在落盘后重新读取验证。`staged` 表示等待人工审阅的建议，不能宣称文件已经修改。
6. 本次目标的工作结束后调用 `task_end {task_id}` 或 `cli task end --task-id ID --json`。待审阅建议仍保持待审阅；单次取消不等于完成任务。重启显示中断的任务，在显式复用原 ID 后继续。旧调用省略 ID 时进入未分组操作。

`online` 经当前 Windows 用户运行中的桌面处理；`offline` 使用该 exe 对应的配置。每次调用自动选择模式，普通工具不会改变人类标签、焦点、选区或滚动位置。

## CLI 参数

以下省略实际 exe 路径与 `cli` 前缀；各命令加 `--json`。文档使用绝对路径。Markdown、引号、换行与 JSON 参数应通过进程参数数组传递。Windows PowerShell 5.1 可能在调用原生程序时剥掉 JSON 引号，此类参数优先用 MCP 或工具提供的参数数组接口。

| 操作 | 命令与参数 |
| --- | --- |
| 任务 | `task create --name 名称`、`task rename --task-id ID --name 名称`、`task list`、`task end --task-id ID` |
| 工作区 | `workspace info [--task-id ID]` |
| 列路径 | `files list [--root 绝对目录] [--subdir 相对子目录] [--depth N]`；深度 1 为当前层，0 为全部 |
| 查找 | `search --query 词 --mode filename或content [--root 绝对目录] [--limit N]`；文件名最多 50 条，内容最多 500 条 |
| 大纲与版本 | `doc outline --path 路径`；返回元数据、H1–H6 ID、行范围与磁盘版本 |
| 读正文 | `doc read --path 路径 [--section-id ID]`，或成对的 `--line-start N --line-end M`；1 起算且包含两端，不与章节选择同时使用 |
| 创建 | `doc create --path 路径 --content 正文 [--frontmatter JSON对象]`；覆盖已有文件必须同时提供 `--overwrite --expected-version 版本` |
| 修改章节 | `doc patch --path 路径 --section-id ID --op replace或append或insert_after --content Markdown --expected-version 版本` |
| 修改元数据 | `doc frontmatter --path 路径 [--set JSON对象] [--unset JSON字符串数组] --expected-version 版本`；set / unset 至少一个 |
| 界面复核 | `doc open --path 路径 [--section-id ID] [--space agent或human]`；须先运行桌面，默认 Agent 空间。用户要求激活人类标签时才用 human |

文档、清单和搜索命令均支持 `--task-id ID`。任务仅组织操作，不增加文件权限、不绕过草稿保护，也不拉起 GUI。

`replace` / `append` 修改标题直属正文并保留子章节；`insert_after` 在子树末尾插入新子节，首标题须恰好比目标低一级。列表或引用内的标题可读，但不作为可写章节目标。YAML 只更新指定顶层键，保持正文字节；无法保全其他元数据时拒绝修改。

## 结果处理

成功返回 `{ "ok": true, "data": ... }`；失败返回 `{ "ok": false, "error": { "code": ... } }` 和非零 CLI 退出码。实际写盘的操作带新 `version` 与 `activityId`。

- `applied` 已落盘；`staged` 仅暂存，等待人工处理。接受后先合入人类草稿，普通保存才写盘，不自动重复提交。
- `CONFLICT` / `SECTION_NOT_FOUND`：重新读取大纲和对应内容，再判断是否修改。
- `OUT_OF_WORKSPACE`：停止，请用户在 Kern 授权所需目录。
- `AGENT_PAUSED`（全部任务）/ `TASK_PAUSED`（此任务）：读与搜仍可继续，写入等待用户恢复；恢复单任务不覆盖全局暂停，不换任务ID绕过。`DRAFT_STATE_UNAVAILABLE`：编辑器未确认状态，没有写盘。
- `AUDIT_PENDING`、超时、取消或断连：先核对磁盘版本，不能盲目重放。取消不能撤回已经提交的写入。
- `HISTORY_FULL`、`SNAPSHOTS_FULL`、`STAGING_FULL` 或 `TASKS_FULL`：停止新工作，由用户处理并保存建议、结束已完成任务或归档不再活动的任务；不能删除状态文件或换任务ID绕过容量。活跃任务与待审阅内容受保护，有限历史不保证旧快照永久可回放。
- 任务、暂停和建议可跨重启恢复。接受只改草稿，接受后未保存的建议重启后重新审阅；恢复不重放文档写入。`STAGING_CORRUPT` 需修复数据或由用户明确保留当前，不能用空内容替代损坏建议。
- `TASK_COMPLETED`：新目标创建新任务。`TASK_BUSY`：等待在途调用结束再报告完成。`TASK_STATE_FAILED`：请用户处理 Kern 中的任务记录错误，不删除记录强行继续。
- `GUI_REQUIRED`：请用户先启动 Kern；离线命令不自动拉起桌面。

只有操作系统明确报告桌面管道不存在才转离线，其他连接失败均返回失败。通过 Kern 工具修改笔记，不直接覆写文件或选择另一份配置来绕过草稿保护。撤回由 Kern 操作流执行并校验版本，不是公开 CLI/MCP 工具。

## MCP

服务启动命令是 `kern-cli.exe` 的绝对路径，参数为 `["mcp"]`。客户端负责初始化和发现工具；查看 `tools/list` 给出的参数定义。文档工具为 `workspace_info`、`list_files`、`search`、`doc_outline`、`doc_read`、`doc_create`、`doc_patch_section`、`doc_update_frontmatter`、`doc_open_in_ui`，均支持可选 `task_id`；任务工具为 `task_create`、`task_rename`、`task_list`、`task_end`。

参数是 JSON：如 `section_id`、`expected_version`、对象 `set`、数组 `unset`。返回的 `structuredContent` 和 `content` 中 JSON 文本均使用相同结果结构；业务失败另设 `isError: true`。stdout 只传协议帧，stdin 关闭即退出；取消只作用于指定请求。每次工具调用重新判断桌面是否运行，不需要因开关窗口重启 MCP 客户端。
