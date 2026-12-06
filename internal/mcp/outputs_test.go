package mcp

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestBoundedReadReassemblesUTF8AndKeepsVersion(t *testing.T) {
	text := strings.Repeat("中文段落\n", 2000)
	var tool tool
	for _, v := range tools {
		if v.name == "doc_read" {
			tool = v
		}
	}
	offset := 0
	got := ""
	for {
		raw, _ := json.Marshal(map[string]any{"path": "note.md", "offset": offset, "max_bytes": 65})
		v, e := callBounded(context.Background(), tool, raw, func(context.Context, []string) (any, error) {
			return map[string]any{"content": text, "version": "same", "line_start": 7}, nil
		})
		if e != nil {
			t.Fatal(e)
		}
		m := v.(map[string]any)
		chunk := m["content"].(string)
		if len(chunk) > 65 || m["version"] != "same" {
			t.Fatal(m)
		}
		if m["selection_complete"] != false || m["page_line_start"] != 7+strings.Count(text[:offset], "\n") || m["page_line_end"] != 7+strings.Count(text[:offset+len(chunk)-1], "\n") {
			t.Fatal("incorrect selection/page metadata", m)
		}
		got += chunk
		if !m["truncated"].(bool) {
			break
		}
		offset = m["next_offset"].(int)
	}
	if got != text {
		t.Fatal("lost bytes")
	}
}
func TestBoundedListMarksAndContinues(t *testing.T) {
	var tool tool
	for _, v := range tools {
		if v.name == "list_files" {
			tool = v
		}
	}
	rows := make([]string, 140)
	for i := range rows {
		rows[i] = "file"
	}
	dispatch := func(context.Context, []string) (any, error) { return rows, nil }
	v, e := callBounded(t.Context(), tool, json.RawMessage(`{}`), dispatch)
	if e != nil {
		t.Fatal(e)
	}
	m := v.(map[string]any)
	if len(m["items"].([]any)) != 50 || m["next_offset"] != 50 || m["truncated"] != true {
		t.Fatal(m)
	}
	v, e = callBounded(t.Context(), tool, json.RawMessage(`{"offset":100}`), dispatch)
	if e != nil {
		t.Fatal(e)
	}
	m = v.(map[string]any)
	if len(m["items"].([]any)) != 40 || m["truncated"] != false {
		t.Fatal(m)
	}
	if _, e = callBounded(t.Context(), tool, json.RawMessage(`{"offset":-1}`), dispatch); e == nil {
		t.Fatal("bad offset accepted")
	}
}

func TestSourceTruncatedSearchRequiresNarrowing(t *testing.T) {
	var search tool
	for _, candidate := range tools {
		if candidate.name == "search" {
			search = candidate
		}
	}
	rows := make([]string, 500)
	value, e := callBounded(t.Context(), search, json.RawMessage(`{"query":"x"}`), func(context.Context, []string) (any, error) {
		return map[string]any{"matches": rows, "truncated": true}, nil
	})
	if e != nil {
		t.Fatal(e)
	}
	result := value.(map[string]any)
	if result["truncated"] != true || result["next_offset"] != nil || result["continuation_hint"] == nil {
		t.Fatal(result)
	}
}
func TestOversizedSingleRowFailsBounded(t *testing.T) {
	var list tool
	for _, candidate := range tools {
		if candidate.name == "list_files" {
			list = candidate
		}
	}
	_, e := callBounded(t.Context(), list, json.RawMessage(`{}`), func(context.Context, []string) (any, error) { return []string{strings.Repeat("x", 65537)}, nil })
	if e == nil {
		t.Fatal("unbounded row returned")
	}
}
