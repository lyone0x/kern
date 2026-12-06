# Connect an agent to Kern

[English](AGENT_SETUP.en.md) | [简体中文](AGENT_SETUP.md)

Install Kern on Windows 10/11 x64. Agents on the same computer's Windows, WSL or Linux VM connect through HTTP MCP. Keep the Kern window open while using its tools.

## Connect

1. Open `kern.exe` and add the notes folder in the sidebar.
2. Open the four-square space overview → **Agent 接入** (Agent connection), then enable **开启 MCP**.
3. Select an address below, click **复制 MCP 配置** (Copy MCP configuration), paste it into your client's MCP settings and reconnect.

| Agent environment | Address |
| --- | --- |
| Windows | `http://127.0.0.1:27182/mcp` |
| WSL mirrored networking | Try `127.0.0.1`; otherwise use a reachable Windows interface address |
| WSL NAT | Windows' WSL virtual-interface address, usually the gateway reported by `ip route show default` inside WSL |
| Linux VM | A reachable Windows host interface, such as a host-only adapter or virtual switch address |

Kern lists its local addresses. All environments share one switch and Token. A regular VM's loopback address points to the VM, and its default gateway is not necessarily the Windows host. No Linux Kern binary is needed.

Example for clients using `mcpServers`:

```json
{
  "mcpServers": {
    "kern": {
      "url": "http://127.0.0.1:27182/mcp",
      "headers": { "Authorization": "Bearer <Token copied from Kern>" }
    }
  }
}
```

Your client must support **MCP Streamable HTTP** and a Bearer header. If it provides separate URL and Token fields, enter the same values there. Select HTTP/Streamable HTTP if it asks for a transport. Keep credentials in personal client settings, outside shared repositories.

For Codex TOML configuration:

```toml
[mcp_servers.kern]
url = "http://127.0.0.1:27182/mcp"
http_headers = { "Authorization" = "Bearer <Token copied from Kern>" }
```

Ask the agent to call `workspace_info` and report the allowed roots without editing anything. It should discover 13 tools. Document paths remain Windows paths even from Linux; use returned paths without translating them into `/mnt/...`.

## Troubleshooting

Run from the agent's environment, using the copied host and port:

```sh
curl --connect-timeout 3 http://127.0.0.1:27182/health
```

Use `curl.exe` in Windows PowerShell. A healthy endpoint returns only `{"status":"ok","app":"kern"}` without requiring a Token.

- Connection refused: verify the window, MCP switch and port. A port conflict is shown in the popover; change the port and copy the configuration again.
- Timeout: check the Windows address, VM networking and Windows Firewall. Confirm any first-use firewall prompt for the intended local/virtual network. Kern does not edit firewall rules.
- `401`: copy the current credentials. Reset Token immediately invalidates the previous Token.
- `403`: use an actual host address listed by Kern. Host and browser Origin validation remain active; permissive CORS is not provided.
- Missing session after restart: reconnect the MCP client. The saved port and Token remain valid, but sessions require initialization again.
- Empty `allowedRoots`: add a notes folder in Kern. Connecting does not grant additional file access.

Closing Kern or disabling MCP stops access. Large text and list results include pagination; follow `next_offset`. Version checks and human draft protection apply to every write.

After installing the section-editing fix, reconnect the client to refresh tool descriptions. For title-only changes use `doc_patch_section` with `rename` and title text as `content`. `replace` now replaces the complete heading and subtree; migrate old body-only replacements to `replace_body`. See the bundled [Kern skill](../skills/kern/SKILL.md) for editing and pagination details.

## Migrate from v0.4.0

The HTTP MCP version removes `kern-cli.exe`, stdio and `install-agent.ps1`. Replace the client's old `command: ...kern-cli.exe` / `args: ["mcp"]` entry with the HTTP configuration above. Notes, tasks and proposals retain their existing data directory. Offline agent access is removed.

Replace older skills that still instruct agents to call the CLI. The bundled `skills/kern/` folder is an optional guide and may be copied manually into your client's skills directory. MCP does not require a skill. [SKILL.md](../skills/kern/SKILL.md) is the English agent guide; [SKILL.zn.md](../skills/kern/SKILL.zn.md) is a Chinese reference.
