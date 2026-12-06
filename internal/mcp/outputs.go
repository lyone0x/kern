package mcp

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/lyone0x/kern/internal/errs"
)

// Pagination belongs to the public MCP boundary. The trusted dispatcher still
// resolves scope and reads disk versions, so pagination cannot grant authority.
func callBounded(ctx context.Context, t tool, raw json.RawMessage, dispatch Dispatch) (any, error) {
	if t.name != "doc_read" && t.name != "search" && t.name != "list_files" {
		args, e := t.argv(raw)
		if e != nil {
			return nil, invalidArgs(e)
		}
		return dispatch(ctx, args)
	}
	values := map[string]json.RawMessage{}
	if len(raw) > 0 && (json.Unmarshal(raw, &values) != nil || values == nil) {
		return nil, invalidArgs(fmt.Errorf("arguments must be an object"))
	}
	number := func(key string, defaultValue, min, max int) (int, error) {
		n := defaultValue
		if v, ok := values[key]; ok {
			if json.Unmarshal(v, &n) != nil || string(v) == "null" {
				return 0, fmt.Errorf("invalid %s", key)
			}
			delete(values, key)
		}
		if n < min || n > max {
			return 0, fmt.Errorf("invalid %s", key)
		}
		return n, nil
	}
	offset, e := number("offset", 0, 0, 1<<30)
	if e != nil {
		return nil, invalidArgs(e)
	}
	limit := 50
	maxBytes := 16384
	if t.name == "doc_read" {
		maxBytes, e = number("max_bytes", 16384, 64, 65536)
	} else {
		limit, e = number("limit", 50, 1, 500)
	}
	if e != nil {
		return nil, invalidArgs(e)
	}
	if t.name == "search" {
		values["limit"] = json.RawMessage("500")
	}
	clean, _ := json.Marshal(values)
	args, e := t.argv(clean)
	if e != nil {
		return nil, invalidArgs(e)
	}
	value, e := dispatch(ctx, args)
	if e != nil {
		return nil, e
	}
	if t.name == "doc_read" {
		data, ok := value.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("unexpected document result")
		}
		text, ok := data["content"].(string)
		if !ok {
			return nil, fmt.Errorf("unexpected document content")
		}
		if offset > len(text) || offset < len(text) && !utf8.RuneStart(text[offset]) {
			return nil, invalidArgs(fmt.Errorf("offset must be a UTF-8 byte boundary within the selected text"))
		}
		end := min(len(text), offset+maxBytes)
		for end < len(text) && !utf8.RuneStart(text[end]) {
			end--
		}
		data["content"] = text[offset:end]
		data["offset"] = offset
		data["total_bytes"] = len(text)
		data["truncated"] = end < len(text)
		// The last page can have truncated=false without containing the whole
		// selected section; expose that distinction before any replacement.
		data["selection_complete"] = offset == 0 && end == len(text)
		if line, ok := data["line_start"].(int); ok && end > offset {
			data["page_line_start"] = line + strings.Count(text[:offset], "\n")
			data["page_line_end"] = line + strings.Count(text[:end-1], "\n")
		}
		if end < len(text) {
			data["next_offset"] = end
		}
		return data, nil
	}
	// Marshal only to normalize the dispatcher's existing typed result shapes.
	encoded, e := json.Marshal(value)
	if e != nil {
		return nil, e
	}
	var result any
	if e = json.Unmarshal(encoded, &result); e != nil {
		return nil, e
	}
	key := "items"
	if t.name == "search" {
		key = "matches"
	}
	out := map[string]any{}
	var rows []any
	switch v := result.(type) {
	case []any:
		rows = v
	case map[string]any:
		out = v
		rows, _ = v["matches"].([]any)
	default:
		return nil, fmt.Errorf("unexpected listing result")
	}
	if offset > len(rows) {
		return nil, invalidArgs(fmt.Errorf("offset exceeds this result set"))
	}
	end := min(len(rows), offset+limit)
	// Bound verbose previews as well as result counts.
	page := []any{}
	size := 0
	for _, row := range rows[offset:end] {
		b, _ := json.Marshal(row)
		if len(b) > 65536 {
			return nil, errs.New("OUTPUT_TOO_LARGE", "单条结果过长，请缩小查询范围。", nil)
		}
		if size+len(b) > 65536 && len(page) > 0 {
			break
		}
		page = append(page, row)
		size += len(b)
	}
	end = offset + len(page)
	sourceTruncated, _ := out["truncated"].(bool)
	out[key] = page
	out["offset"] = offset
	out["total"] = len(rows)
	out["truncated"] = sourceTruncated || end < len(rows)
	if sourceTruncated {
		// Concurrent content search can produce a different capped subset on
		// the next call. Do not advertise offsets over an unstable source set.
		out["continuation_hint"] = "Narrow root or query until the source is no longer truncated."
	} else if end < len(rows) {
		out["next_offset"] = end
	}
	return out, nil
}
func invalidArgs(e error) error {
	return errs.New("INVALID_ARGUMENT", "工具参数无效。", strings.TrimSpace(e.Error()))
}
