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

Choose the smallest section edit:

- `rename`: pass only the new single-line title in `content`; heading level, body and child sections stay intact. Use this for title-only requests.
- `replace`: pass the complete section, starting with a heading at the target's level and including all desired child sections. Its range matches `doc_read(section_id)`: heading through the line before the next peer/ancestor heading. Assemble all pages at the same version first.
- `replace_body`: replace only the direct body, preserving the heading and child sections. **v0.5.0 callers that sent body-only `replace` must use this operation.**
- `append`: add to the direct body before child sections. `insert_after`: add a child after the subtree, starting exactly one heading level deeper.

Successful patches return `section` with the updated ID and range; a rename changes descendant IDs too. Use the returned version and new ID for a narrow verification read. A `staged` response instead returns `proposed_section`; its new ID is usable only after acceptance and saving. Nested list/quote headings remain read-only section targets. YAML operations preserve body bytes.

Line reads accept either `line_start` or `line_end`; omitted bounds mean line 1 or EOF, and an end beyond EOF is clamped. Nonpositive/reversed bounds or a start beyond EOF return `INVALID_RANGE` with `detail.total_lines`. Section and line selectors are exclusive. Responses include the selected `line_start`/`line_end`, document `total_lines`, and this chunk's `page_line_start`/`page_line_end` (chunks may split a line). `selection_complete` is true only if this one response contains the whole selected interval; the final page alone is not a complete section.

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
