---
name: kern
description: Find, read, create or edit Kern Markdown notes, update sections or YAML metadata, and send documents for review through connected Kern MCP tools.
compatibility: A running Windows Kern desktop with HTTP MCP enabled and connected to the agent client.
---

# Kern

## Workflow

1. Call `workspace_info`. Work within `allowedRoots`; if empty, ask the user to add the intended folder in Kern. Use Windows document paths exactly as returned, even when the agent runs in WSL or Linux.
2. Create a task with `task_create {name}` and reuse its ID as `task_id` for related calls. Recover IDs with `task_list`; refine names with `task_rename`.
3. Find notes with `list_files` or `search`, then read `doc_outline` and the needed `doc_read` section. These return disk content, never private human drafts. Copy `section_id` and `version` exactly.
4. Apply the requested change with a fresh `expected_version`. Verify an `applied` result on disk. Report `staged` as a proposal awaiting review; accepting it merges into the user's draft, and their normal save writes it to disk.
5. Call `task_end {task_id}` when the goal is finished. Pending review remains pending. Explicit reuse resumes an interrupted task; a completed task requires a new ID for new work.

## Reading and editing

Inspect the connected tools' schemas for parameters. `doc_read` defaults to 16 KiB and lists to 50 rows. For `next_offset`, retain the same selectors and query; document offsets count UTF-8 bytes within the selected text. Check `version` between pages and restart the read if it changes. A truncated search without `next_offset` requires a narrower root or query. `list_files` depth 0 is recursive.

`replace` and `append` affect the heading's direct body while preserving child sections. `insert_after` adds a child after the section subtree; the first heading must be exactly one level deeper. Nested list/quote headings can be read but are not writable section targets. YAML operations change specified top-level keys and preserve body bytes.

`doc_open_in_ui` defaults to Agent space. Request `space: human` only when the user wants their editor tab activated. Ordinary tool calls preserve human focus and tabs.

## Results and recovery

`structuredContent` and the JSON text in `content` carry the same `{ok,data}` or `{ok:false,error}` envelope. Business failures set `isError`. Applied mutations include a new `version` and `activityId`.

- `CONFLICT` / `SECTION_NOT_FOUND`: reread the outline and affected text before deciding the next edit.
- `OUT_OF_WORKSPACE`: ask the user to authorize the intended folder in Kern.
- `AGENT_PAUSED` / `TASK_PAUSED`: wait for the user to resume writes; reads remain available. Retain the task ID. A task-level resume does not override a global pause.
- `DRAFT_STATE_UNAVAILABLE`: the editor could not confirm its state; nothing was written.
- `AUDIT_PENDING`, timeout, cancellation or connection loss: reconnect and inspect disk versions before retrying. Cancellation does not undo a committed write.
- Capacity errors (`HISTORY_FULL`, `SNAPSHOTS_FULL`, `STAGING_FULL`, `TASKS_FULL`): let the user review/save proposals, end completed tasks or archive inactive ones. Keep active work and state files intact.
- `STAGING_CORRUPT` / `TASK_STATE_FAILED`: retain evidence for repair or an explicit user decision in Kern. Recovery does not replay writes; accepted but unsaved proposals return for review after restart.
- `TASK_BUSY`: let calls finish before ending the task. Historical snapshots are bounded and may no longer be available.

Use Kern tools for note changes so all writes retain scope, version and draft protection. Rollback is a user action in Kern's activity history. Changing task IDs or writing files directly must not bypass a pause, proposal or permission boundary.

## Connection

Kern provides the HTTP URL and Bearer configuration in space overview → Agent connection. See the bundled `guide/AGENT_SETUP.en.md` for client setup. A closed window or disabled MCP means access is unavailable; ask the user to open/enable it. After restart, initialize a new MCP session. Reuse the saved configuration unless the port or Token changed. There is no CLI or offline fallback.
