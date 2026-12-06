# Kern 技能中文参考

Agent 正式加载 [SKILL.md](SKILL.md)。本页供人阅读。

1. Windows 中打开 Kern 并开启 HTTP MCP，客户端使用「Agent 接入」中复制的配置。Windows、WSL 和同机 Linux 虚拟机使用相同工具；Linux 端仍按返回的 Windows 路径操作笔记。
2. 先调用 `workspace_info`，只操作 `allowedRoots`。创建一个有意义的 `task_create` 任务，相关调用复用 `task_id`，结束后调用 `task_end`。
3. 通过 `list_files` / `search` 找文件，再读 `doc_outline` 和需要的 `doc_read` 章节。读取的是磁盘内容，不包含用户未保存的草稿。
4. 写入使用刚读到的 `section_id` 和 `expected_version`。`applied` 表示已写盘，`staged` 表示等待人工审阅；接受建议只合入草稿，仍需用户保存。
5. 长文默认返回 16 KiB，列表默认 50 条；按 `next_offset` 继续。文档偏移按 UTF-8 字节计数，保持同一章节或行范围，并核对每页版本；版本变化就重新读取。搜索截断但没有下一页时缩小范围。
6. 冲突先重读；暂停写入等待用户恢复；目录越界由用户授权。超时、取消或断线后先核对磁盘再重试，已提交的修改不会因取消自动撤回。
7. 任务、暂停和建议在重启后保留；损坏状态需要修复或用户明确处理，不能删除状态文件或换任务 ID 绕过保护。
8. `doc_open_in_ui` 默认进入 Agent 空间。只有用户要求激活编辑标签时才传 `space: human`。撤回由用户在 Kern 操作历史中执行。

章节修改按意图选择：`rename` 的 `content` 只传新标题文字，正文和子章节不变；`replace` 整节替换，范围与章节读取一致，必须包含同级新标题及需要保留的全部子章节；`replace_body` 只替换直属正文。v0.5.0 使用正文式 `replace` 的调用需迁到 `replace_body`。`append` 追加直属正文，`insert_after` 在子树末尾插入下一级章节。

应用成功返回新 `version` 和 `section`（新 ID、行范围），可定点核对；改父标题后子章节 ID 也会变化。暂存返回 `proposed_section`，新 ID 要等接受并保存后才能读取。读取长节必须取齐同版本的所有页再整节替换；`selection_complete` 仅表示本次响应是否包含整个选区，最后一页的 `truncated:false` 不代表拿到了全节。

按行读取可只传起始行或结束行，省略端分别为第 1 行、末行，结束行越界自动收敛。非正数、倒序或起始行越界返回带 `detail.total_lines` 的 `INVALID_RANGE`。响应给出选区行范围、全文行数和当前页行范围，字节分页可能切断一行；章节 ID 与行号不能同时指定。

关闭 Kern 或 MCP 开关后无法访问；重启后客户端重新握手。没有 CLI 或离线回退。完整接入步骤见发行包中的 `guide/AGENT_SETUP.md`。
