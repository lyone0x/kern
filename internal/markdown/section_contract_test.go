package markdown

import (
	"bytes"
	"strings"
	"testing"
)

func TestSectionReadReplaceRoundTrip(t *testing.T) {
	raw := []byte("\ufeff# Parent\r\nintro\r\n## Child\r\n```go\r\ncode()\r\n```\r\n# Neighbor\nkeep")
	idx, err := Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	selected, err := idx.ReadSection(idx.Sections[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	got, err := PatchSection(raw, idx.Sections[0].ID, "replace", string(selected))
	if err != nil || !bytes.Equal(got, raw) {
		t.Fatalf("read→replace duplicated or changed bytes: %q %v", got, err)
	}
	replacement := bytes.Replace(selected, []byte("# Parent"), []byte("# Renamed"), 1)
	got, err = PatchSection(raw, idx.Sections[0].ID, "replace", string(replacement))
	want := bytes.Replace(raw, []byte("# Parent"), []byte("# Renamed"), 1)
	if err != nil || !bytes.Equal(got, want) {
		t.Fatalf("whole-section replacement: %q %v", got, err)
	}
}

func TestRenameHeadingPreservesBodyAndSyntax(t *testing.T) {
	for _, raw := range []string{
		"\ufeff## Old  ##  \r\nbody\r\n### Child\ncode\n## Next\nkeep",
		"Title\r\n-----\r\nbody\n## Next\nkeep",
		"  ###### Old\r\nbody", "# Old", "#\nbody\n",
		"# Old ###\nbody", "# \tOld\t\t##\r\nbody", "# ##\nbody\n",
	} {
		idx, err := Parse([]byte(raw))
		if err != nil {
			t.Fatal(err)
		}
		got, err := PatchSection([]byte(raw), idx.Sections[0].ID, "rename", "New 标题")
		old := idx.Sections[0].Title
		want := strings.Replace(raw, old, "New 标题", 1)
		if old == "" {
			want = strings.Replace(raw, "#", "# New 标题", 1)
		}
		if err != nil || string(got) != want {
			t.Fatalf("rename %q: got %q want %q, %v", raw, got, want, err)
		}
	}
}

func TestWholeSectionRejectsAmbiguousPayload(t *testing.T) {
	raw := []byte("# Parent\n## Target\nbody\n### Child\nkeep\n## Next\nneighbor\n")
	for _, content := range []string{"", "only body", "# Wrong level\nbody", "## New\nbody\n## Peer\nx", "## New\nbody\n# Parent\nx", "> ## Quoted\nx"} {
		if _, err := PatchSection(raw, "sec:Parent/Target#1", "replace", content); err == nil {
			t.Fatalf("accepted ambiguous replacement %q", content)
		}
	}
	for _, content := range []string{"", "New\n## Injected", "\ufeffNew", "New\n", "\rNew", "## New", "New ##"} {
		if _, err := PatchSection(raw, "sec:Parent/Target#1", "rename", content); err == nil {
			t.Fatalf("accepted ambiguous rename %q", content)
		}
	}
}
