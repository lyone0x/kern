# Use Kern with your agent

[English](AGENT_SETUP.en.md) | [简体中文](AGENT_SETUP.md)

Install Kern on Windows 10/11 x64, open `kern.exe`, and add the note folders you want the agent to access. Keep `kern.exe` and `kern-cli.exe` together. The desktop interface currently uses Chinese; the Agent Skill, MCP tool descriptions, and this guide are available in English.

| Connection | How the agent learns to use Kern | Suitable clients |
| --- | --- | --- |
| Skill + CLI | The client discovers the skill, reads its instructions when needed, and runs `kern-cli.exe` through a shell | Codex, Claude Code, Pi, and other agents with local skills and shell access |
| Stdio MCP | The client starts `kern-cli.exe mcp` and discovers document and task tools, their schemas, and usage instructions | Clients that support local Stdio MCP, including those without shell access |

Either connection works on its own; you can also install both. They share workspace permissions, version checks, and draft protection. Installing a skill does not install Kern or authorize any note folders. MCP needs no API key, network listener, or separate Kern service.

## Install the Skill

### From the portable ZIP or EXE installer

Open PowerShell in the Kern installation directory and run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\integrations\install-agent.ps1 -Agent codex
```

Replace `codex` with `claude` or `pi` as needed. The bundled script uses the adjacent CLI and skill files, so installation works offline. The execution-policy option applies only to that PowerShell process.

### From GitHub

Install a published version of Kern first. Set its actual CLI path below; the script uses the matching source tag. For an unpublished candidate, use the bundled offline installer instead.

```powershell
$kernCli = 'D:\Apps\Kern\kern-cli.exe'
$kernVersion = (& $kernCli --version | ConvertFrom-Json).data.version
if ($LASTEXITCODE -ne 0 -or !$kernVersion) { throw 'Cannot read Kern version' }
$kernTag = "v$kernVersion"
Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/lyone0x/kern/$kernTag/integrations/install-agent.ps1" -OutFile "$env:TEMP\kern-install-agent.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\kern-install-agent.ps1" -Agent codex -CliPath $kernCli -Ref $kernTag
```

You can also download with `curl.exe -fL URL -o FILE`. Save the script before running it. A standalone script downloads both skill documents from `-Ref`; the default is `main`, but a release tag keeps versions aligned. A script inside a source checkout or distribution uses its bundled skill files instead. For an explicit offline source, pass `-SourceRoot 'D:\Kern source'`.

| Option | Default destination |
| --- | --- |
| `-Agent codex` | `%USERPROFILE%\.agents\skills\kern\` |
| `-Agent claude` | `%USERPROFILE%\.claude\skills\kern\` |
| `-Agent pi` | `%USERPROFILE%\.pi\agent\skills\kern\` |
| `-Agent custom -SkillsDir 'D:\Agent\skills'` | `D:\Agent\skills\kern\` |

`-SkillsDir` overrides the destination for any agent. Supply the **parent skills directory**; the script creates `kern/` inside it. This also supports project-level installations.

The installer verifies `kern-cli.exe --version`, then installs the English `SKILL.md`, the Chinese reading copy `SKILL.zn.md`, and `references/kern-location.json` with the actual CLI path. An identical reinstall changes nothing. To update a modified skill or a moved executable, add `-Force`: the previous skill is backed up as a ZIP, and additional custom files are preserved. PATH, agent configuration, note permissions, and note content are unchanged.

### Load the Skill

Restart or reload your agent, then ask:

> Use Kern to list my authorized workspaces and find my project plan. Do not edit it yet.

Codex accepts an explicit `$kern` mention; Claude Code uses `/kern`; Pi supports `/reload` followed by `/skill:kern`. Automatic discovery does not guarantee automatic selection, so mentioning Kern makes your intent clear. Leaving a skill in the application directory alone does not install it into an agent. A client without skill discovery can read the English file explicitly, but still needs shell or MCP access to execute tools.

## Connect MCP

The server command is the absolute path to `kern-cli.exe`, with `mcp` as its only argument. Use the path printed by the installer and your client's registration command. A Skill is optional.

```powershell
# Codex CLI / IDE
codex mcp add kern -- 'D:\Apps\Kern\kern-cli.exe' mcp
codex mcp list

# Claude Code, user scope
claude mcp add --transport stdio --scope user kern -- 'D:\Apps\Kern\kern-cli.exe' mcp
claude mcp get kern

# Pi versions with native MCP support
pi mcp add kern -- 'D:\Apps\Kern\kern-cli.exe' mcp
pi mcp list
```

Run only the group for your client. If a `kern` server already exists, inspect its path and manage updates through that client. The installer prints these commands without modifying client settings. Complete the client's normal tool-enablement flow, then restart or reload it.

For clients such as Claude Desktop or Cursor that accept `mcpServers` JSON, merge this entry into the existing configuration:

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

Codex uses TOML instead:

```toml
[mcp_servers.kern]
command = 'D:\Apps\Kern\kern-cli.exe'
args = ["mcp"]
```

To generate configuration with your actual path and correct escaping:

```powershell
# Codex TOML
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\integrations\install-agent.ps1 -Agent codex -CliPath 'D:\Apps\Kern\kern-cli.exe' -PrintMcpConfig

# Generic mcpServers JSON
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\integrations\install-agent.ps1 -Agent custom -CliPath 'D:\Apps\Kern\kern-cli.exe' -PrintMcpConfig
```

This mode prints configuration without installing a skill or changing client settings. `command` is one executable path, not a PowerShell command string. The MCP client starts and manages the process; a separately launched terminal process is not a server it can attach to.

This release supports native Windows clients. Cloud/web agents that cannot start a local process cannot use this Stdio endpoint directly. There is no remote HTTP MCP endpoint, and WSL/SSH path and process handling is not covered by the installer.

## Verify the connection

1. Confirm that the client discovers the document tools (`workspace_info`, `list_files`, `search`, `doc_outline`, `doc_read`, `doc_create`, `doc_patch_section`, `doc_update_frontmatter`, `doc_open_in_ui`) and task tools (`task_create`, `task_rename`, `task_list`, `task_end`).
2. Ask the agent to call `workspace_info`. It reports `online` while Kern is running and `offline` after a normal shutdown. Only UI review requires the desktop to stay open.
3. Check `allowedRoots`, then read an outline from one authorized folder. An empty list means you need to add a folder in Kern; installing Skill/MCP does not grant access.
4. The agent creates a named task for each goal, uses its `task_id` on related document calls, and calls `task_end` when its work is finished. For CLI, use `task create --name NAME`, `--task-id ID` on related calls, and `task end --task-id ID`. Calls without an ID remain compatible as ungrouped activity. Kern's top-right space entry shows actual calls; select it to view a task without interrupting your editing space.
5. Read the latest version before editing. `applied` means a disk write; `staged` means a proposal awaiting human review, even after the task ends. After cancellation or a lost connection, re-read the document before retrying.
6. Tasks, write pauses, and pending proposals survive restarts. Open “任务历史” (Task history) from the space overview to inspect archived tasks; archiving hides the entry without deleting notes. Kern retains the latest 50 ended or archived tasks plus protected pending work, with bounded activity and snapshot storage. Accepting still requires a save; an accepted but unsaved proposal returns for review after interruption. Recovery errors stay visible, with a retry after repairing the data.

If the desktop and CLI see different notes, check whether they use different installations or portable `data/` folders. Use the correct installation rather than copying configuration to bypass protection. Moving a portable installation requires updating both the Skill (`-Force`) and the MCP executable path.

## Update or remove

- Use the [application update flow](RELEASE_NOTES.en.md#update-kern) for Kern itself. Before restarting an installed copy, close MCP clients using its executable when prompted.
- After upgrading Kern, rerun the Skill installer from the new distribution. Use `-Force` when skill content or executable paths change; application updates preserve your existing Agent configuration.
- To remove the Skill, delete `kern/` from the chosen agent's skill directory. Keep or remove adjacent `kern-backup-*.zip` files as needed. This does not remove Kern or notes.
- Remove MCP through the client: `codex mcp remove kern`, `claude mcp remove --scope user kern`, or `pi mcp remove kern`.
- Running `uninstall.exe` leaves personal agent configuration alone. Remove stale connections after uninstalling Kern.

References: [Agent Skills](https://agentskills.io/specification), [Codex Skills](https://developers.openai.com/codex/skills), [Codex MCP](https://developers.openai.com/codex/mcp), [Claude Code Skills](https://code.claude.com/docs/en/skills), [Claude Code MCP](https://code.claude.com/docs/en/mcp). Client entry points can change between versions; consult the installed client's help.
