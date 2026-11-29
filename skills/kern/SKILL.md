---
name: kern
description: Work with Markdown notes in Kern. Use when the user asks to find, read, create, organize, or edit Kern notes, update a section or YAML metadata, or send a document to Kern for review. Uses authorized workspaces and versioned edits while protecting human drafts.
compatibility: Windows 10/11, a local Kern installation, and a shell tool or Kern stdio MCP connection.
---

# Kern

## Start a session

1. Choose one available transport. Prefer the connected Kern MCP tools when available; otherwise use `kern-cli.exe`. For CLI, read `references/kern-location.json` in this skill directory if present and use its `executable` absolute path. Otherwise resolve `kern-cli.exe` from PATH or obtain its installed path from the user. Keep the CLI beside the matching `kern.exe` and portable `data/` if used.
2. Call `workspace_info`, or `kern-cli.exe cli workspace info --json`. Continue only within the returned `allowedRoots`. If empty, ask the user to add the intended folder in Kern. A successful install does not authorize any notes.
3. Create one task for the user's goal with `task_create {name}` or `cli task create --name NAME --json`. Keep its returned `id`; include it as `task_id` / `--task-id ID` on each related read, search and write. Reuse the same ID across calls and transports; name it after the goal, not the client or command. Use `task_list` to recover the ID and `task_rename` to refine its name.
4. Find the target with `list_files` or `search`, then fetch `doc_outline` and the needed section with `doc_read`. Copy returned `section_id` and `version` values exactly. Reads and search use **disk content**, including when online; they do not expose human drafts.
5. Apply the smallest requested change with a fresh `expected_version`. Read the result and verify the intended section when it was applied. A `staged` result is a proposal awaiting human review, not a completed disk edit. Report that distinction to the user.
6. When your work for this goal is finished, call `task_end {task_id}` or `cli task end --task-id ID --json`. Pending human review remains pending after the task ends. Keep unfinished work open; a cancelled call is not a completed task. A restored interrupted task resumes when you explicitly reuse its ID. Calls without an ID remain compatible as ungrouped activity.

`mode: online` routes through the running desktop of the current Windows user. `offline` uses the configuration belonging to the selected executable. The transport chooses this automatically on each call. Ordinary tools keep human tabs, focus, selection, and scroll position unchanged.

## CLI reference

The prefix is the resolved executable followed by `cli`. Append `--json`; output is a single JSON envelope. Use absolute document paths. Pass arguments as a process argument array, especially Markdown with quotes/newlines and JSON values; avoid constructing shell command strings. Windows PowerShell 5.1 native quoting can strip JSON quotes: use MCP or your runner's argument-array API for those values.

| Task | Command and options |
| --- | --- |
| Tasks | `task create --name NAME`, `task rename --task-id ID --name NAME`, `task list`, `task end --task-id ID` |
| Workspace | `workspace info [--task-id ID]` |
| List | `files list [--root ABS_DIR] [--subdir REL_DIR] [--depth N]` — depth 1 is the current level; 0 is recursive |
| Search | `search --query TEXT --mode filename|content [--root ABS_DIR] [--limit N]` — at most 50 filename or 500 content results |
| Outline | `doc outline --path PATH` — frontmatter, H1–H4 IDs, line ranges, disk version |
| Read | `doc read --path PATH [--section-id ID]` or paired `--line-start N --line-end M` (1-based, inclusive); do not combine section and line selectors |
| Create | `doc create --path PATH --content MARKDOWN [--frontmatter JSON_OBJECT]` — replacing an existing file also requires `--overwrite --expected-version VERSION` |
| Patch | `doc patch --path PATH --section-id ID --op replace|append|insert_after --content MARKDOWN --expected-version VERSION` |
| Metadata | `doc frontmatter --path PATH [--set JSON_OBJECT] [--unset JSON_STRING_ARRAY] --expected-version VERSION` — supply set and/or unset |
| Review in UI | `doc open --path PATH [--section-id ID] [--space agent|human]` — requires a running desktop; defaults to Agent space. Use `human` only when the user requests activation of their tab |

All document, list and search commands also accept `--task-id ID`. The task groups observations; it never adds file access, bypasses draft protection or launches the GUI.

`replace` and `append` affect the heading's direct body, preserving child sections. `insert_after` adds a child after the section subtree; its first heading must be exactly one level below the target. Headings nested in lists/quotes are readable but are not writable section targets. Frontmatter operations change specified top-level YAML keys and preserve body bytes; edits that cannot preserve unrelated metadata are rejected.

## Results and recovery

Success is `{ "ok": true, "data": ... }`; failure is `{ "ok": false, "error": { "code": ... } }` with a nonzero CLI exit code. A committed mutation includes its new `version` and `activityId`.

- `status: applied`: the change is on disk. `status: staged`: the human has unsaved work; wait for their review. Acceptance merges into their draft; normal editor save commits it. Do not resubmit to force a write.
- `CONFLICT` / `SECTION_NOT_FOUND`: re-read the outline and affected content, then reassess the requested edit.
- `OUT_OF_WORKSPACE`: stop and ask the user to authorize the intended folder in Kern.
- `AGENT_PAUSED` (all tasks) / `TASK_PAUSED` (this task): reads and searches remain available. Wait for the user to resume the applicable write controls; a per-task resume does not override a global pause. Keep the task ID. `DRAFT_STATE_UNAVAILABLE`: the editor could not confirm its state; nothing was written.
- `AUDIT_PENDING`, timeout, cancellation, or a lost connection: inspect the current disk version before any further mutation. Cancellation cannot undo a committed write; never blindly replay it.
- `HISTORY_FULL`, `SNAPSHOTS_FULL`, `STAGING_FULL`, or `TASKS_FULL`: stop new work and let the user review/save proposals, end finished tasks, or archive inactive tasks. Active work and pending proposals are protected; do not delete state files or switch task IDs to bypass the limit. Recent history is bounded, so an old snapshot may no longer be replayable.
- Tasks, write pauses, and proposals survive restarts. Accepting only changes the user's draft; an accepted but unsaved proposal returns for review after restart. Recovery never replays a note write. `STAGING_CORRUPT` needs repair or an explicit user decision to discard; the original evidence stays intact.
- `TASK_COMPLETED`: create a new task for a new goal. `TASK_BUSY`: let active calls finish before ending it. `TASK_STATE_FAILED`: ask the user to resolve the task state error in Kern; do not delete records to force progress.
- `GUI_REQUIRED`: ask the user to start Kern for UI review. Offline commands do not automatically launch it.

Only a confirmed missing desktop pipe permits offline execution. Other connection failures fail closed. Use Kern's tools for changes to Kern notes; do not bypass draft protection by rewriting files or selecting a different configuration. Rollback is a version-checked action in Kern's operation history, not a public CLI/MCP tool.

## MCP reference

The local server is the absolute `kern-cli.exe` path with `args: ["mcp"]`. The client handles initialization and `tools/list`; inspect those schemas rather than converting CLI spellings mechanically. Document tools are `workspace_info`, `list_files`, `search`, `doc_outline`, `doc_read`, `doc_create`, `doc_patch_section`, `doc_update_frontmatter`, and `doc_open_in_ui`; each accepts optional `task_id`. Task tools are `task_create`, `task_rename`, `task_list`, and `task_end`. Use JSON parameters such as `section_id`, `expected_version`, `set` (object), and `unset` (array).

Results expose the same envelope in `structuredContent` and JSON text in `content`; business failures also set `isError: true`. Stdio stdout carries only protocol frames; closing stdin stops the server. A request cancellation targets that request only. Desktop startup/shutdown is detected per call without restarting the MCP client.
