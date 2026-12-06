package markdown

import (
	"bytes"
	"testing"
)

func TestWholeReplacementKeepsSurroundingBytes(t *testing.T) {
	for _, tc := range []struct{ raw, id, content, want string }{
		{"\ufeff## Old\r\nbody\r\n### Child\r\nremove\r\n## Next\nkeep", "sec:Old#1", "## New\nnew body", "\ufeff## New\r\nnew body\r\n## Next\nkeep"},
		{"\ufeff---\r\nx: y\r\n---\r\nTitle\r\n=====\r\nbody\r\n## Child\r\nremove\r\n# Next\nkeep", "sec:Title#1", "Renamed\n=======\nnew", "\ufeff---\r\nx: y\r\n---\r\nRenamed\r\n=======\r\nnew\r\n# Next\nkeep"},
		{"# Parent\n## Same\none\n## Same\ntwo", "sec:Parent/Same#2", "## Changed\nlast", "# Parent\n## Same\none\n## Changed\nlast"},
	} {
		got, e := PatchSection([]byte(tc.raw), tc.id, "replace", tc.content)
		if e != nil || string(got) != tc.want {
			t.Fatalf("%q: %q %v", tc.id, got, e)
		}
	}
}

func TestSectionEditsRespectReadOnlyContainers(t *testing.T) {
	raw := []byte("> ## Quote\n> body\n\n# Next\nkeep\n")
	idx, e := Parse(raw)
	if e != nil {
		t.Fatal(e)
	}
	for _, op := range []string{"replace", "replace_body", "rename", "append", "insert_after"} {
		if _, e = PatchSection(raw, idx.Sections[0].ID, op, "## New\nx"); e == nil {
			t.Fatal("edited container", op)
		}
	}
}

func TestWholeReplacementCannotConsumeNeighbor(t *testing.T) {
	raw := []byte("## Target\nold\n## Neighbor\nkeep\n")
	for _, content := range []string{"## New\n```go\ncode", "## New\n<!-- unclosed"} {
		if _, err := PatchSection(raw, "sec:Target#1", "replace", content); err == nil {
			t.Fatalf("replacement swallowed neighboring section: %q", content)
		}
	}
}

func TestWholeSectionMixedNewlineNoop(t *testing.T) {
	raw := []byte("# A\r\nbody\n## Child\r\ntext\n# Next\r\nkeep")
	idx, e := Parse(raw)
	if e != nil {
		t.Fatal(e)
	}
	text, e := idx.ReadSection(idx.Sections[0].ID)
	if e != nil {
		t.Fatal(e)
	}
	got, e := PatchSection(raw, idx.Sections[0].ID, "replace", string(text))
	if e != nil || !bytes.Equal(got, raw) {
		t.Fatalf("%q %v", got, e)
	}
}
