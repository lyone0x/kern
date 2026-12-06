# 让 Agent 使用 Kern

[English](AGENT_SETUP.en.md) | [简体中文](AGENT_SETUP.md)

Kern 安装在 Windows 10/11 x64。Agent 可以运行在这台电脑的 Windows、WSL 或 Linux 虚拟机里，统一通过 HTTP MCP 连接。使用期间保持 Kern 窗口打开。

## 三步接入

1. 打开 `kern.exe`，在侧边栏添加允许 Agent 使用的笔记目录。
2. 点击右上角四格「空间总览」→「Agent 接入」，打开「开启 MCP」。
3. 按下表选择连接地址，点击「复制 MCP 配置」，粘贴到客户端的 MCP 设置并重新连接。

| Agent 的运行环境 | 选择的地址 |
| --- | --- |
| Windows 本机 | `http://127.0.0.1:27182/mcp` |
| WSL Mirrored | 可先使用 `127.0.0.1`；不通时使用可达的 Windows 网卡地址 |
| WSL NAT | Windows 的 WSL 虚拟网卡地址，通常为 WSL 中 `ip route show default` 显示的网关 IP |
| Linux 虚拟机 | 虚拟机可访问的 Windows 宿主机网卡 IP，例如 host-only 或虚拟交换机上的地址 |

Kern 会列出本机地址，三种环境共用一个开关和同一枚 Token。普通 Linux 虚拟机不能使用 `127.0.0.1` 访问 Windows；其默认网关也不一定是宿主机。无需在 Linux 安装 Kern 二进制。

复制得到的配置形如：

```json
{
  "mcpServers": {
    "kern": {
      "url": "http://127.0.0.1:27182/mcp",
      "headers": { "Authorization": "Bearer <从 Kern 复制的 Token>" }
    }
  }
}
```

以上是 `mcpServers` 格式示例。客户端须支持 **MCP Streamable HTTP** 和 Bearer 请求头；使用独立 URL/Token 输入框的客户端，分别填写相同的值。若客户端要求传输类型，选择 HTTP/Streamable HTTP。Token 属于访问凭据，保存在自己的客户端配置中，不提交到共享仓库。

Codex 使用 TOML 配置时，对应条目为：

```toml
[mcp_servers.kern]
url = "http://127.0.0.1:27182/mcp"
http_headers = { "Authorization" = "Bearer <从 Kern 复制的 Token>" }
```

连接后可让 Agent：「调用 Kern 的 `workspace_info`，列出已授权目录；先不要修改笔记。」正常应发现 13 个工具，并返回 Kern 当前的授权目录。文档路径始终是 Windows 路径；直接使用工具返回的路径，不转换为 `/mnt/...`。

## 连不上时

先在 Agent 所在环境探活，将 IP 和端口换成复制的地址：

```sh
curl --connect-timeout 3 http://127.0.0.1:27182/health
```

Windows PowerShell 使用 `curl.exe`。成功只返回 `{"status":"ok","app":"kern"}`，无需 Token。

- 连接拒绝：检查 Kern 是否打开、MCP 是否开启，以及端口是否一致。端口占用时浮层明确提示，改端口后重新复制配置。
- 超时：核对宿主机地址、虚拟机网络模式和 Windows 防火墙；首次系统提示放行时按所用的本机/虚拟网络确认。Kern 不自动修改防火墙规则。
- `401`：重新复制配置；「重置 Token」会立即使旧凭据失效。
- `403`：使用 Kern 列出的实际宿主机 IP；服务会拒绝非法 Host 和浏览器来源，不提供宽松 CORS。
- 重启后提示 session 不存在：让客户端重新连接。端口及 Token 未修改时配置仍有效，但 MCP 会话需要重新初始化。
- `allowedRoots` 为空：在 Kern 添加笔记目录；网络连接本身不增加文件权限。

关闭 MCP 或退出 Kern 后，Agent 无法继续访问。长文与列表会分页，客户端应按 `next_offset` 续读；写入依旧经过版本校验和草稿保护。

升级章节编辑修复版后，让客户端重新连接以刷新工具说明：只改标题使用 `doc_patch_section` 的 `rename`（`content` 只传标题文字）；`replace` 替换包含标题和子章节的完整区间，旧的正文式替换改用 `replace_body`。操作细节见随包 [Kern 技能中文参考](../skills/kern/SKILL.zn.md)。

## 从 v0.4.0 迁移

引入 HTTP MCP 的版本移除 `kern-cli.exe`、stdio 入口及 `install-agent.ps1`。删除客户端里 `command: ...kern-cli.exe`、`args: ["mcp"]` 的旧条目，换成上面的 HTTP 配置。笔记目录、草稿、任务和审阅记录继续使用原有数据目录；没有离线 Agent 模式。

旧技能若仍指导调用 CLI，请替换为新包中的 `skills/kern/` 内容。技能是可选操作指南：可手动复制到客户端的技能目录；MCP 连接并不依赖技能安装。英文 [SKILL.md](../skills/kern/SKILL.md) 为 Agent 使用正文，[SKILL.zn.md](../skills/kern/SKILL.zn.md) 为中文参考。
