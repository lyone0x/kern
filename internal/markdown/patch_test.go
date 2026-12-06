package markdown

import (
	"bytes"
	"encoding/json"
	"testing"
)

func TestPatchDirectBodyPreservesSubsectionsAndSetext(t *testing.T) {
	s := "\ufeff---\r\ntitle: old\r\n---\r\n主题\r\n====\r\n旧正文\r\n## 子节\r\n子节内容\r\n# 邻章\n末尾"
	for _, tc := range []struct{ op, text, old, new string }{
		{"replace_body", "新正文\n第二行", "旧正文\r\n", "新正文\r\n第二行\r\n"}, {"append", "追加", "旧正文\r\n", "旧正文\r\n追加\r\n"}, {"insert_after", "## 增补\n说明", "子节内容\r\n", "子节内容\r\n## 增补\r\n说明\r\n"},
	} {
		got, err := PatchSection([]byte(s), "sec:主题#1", tc.op, tc.text)
		if err != nil || !bytes.Equal(got, bytes.Replace([]byte(s), []byte(tc.old), []byte(tc.new), 1)) {
			t.Fatalf("%s: %q %v", tc.op, got, err)
		}
	}
}
func TestPatchFrontmatterChangesOnlyNamedEntries(t *testing.T) {
	src := "\ufeff---\r\n# header\r\ntitle: 'old' # inline\r\nlist: [A, B]\r\nobsolete: yes\r\n# other key\r\nother: |\r\n  two lines\r\n  of text\r\n---\r\n\r\n# 正文\n尾巴"
	set := map[string]json.RawMessage{"title": json.RawMessage(`"new"`), "enabled": json.RawMessage(`true`)}
	out, err := UpdateFrontmatter([]byte(src), set, []string{"obsolete"})
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range []string{"\ufeff---\r\n# header\r\n", "# inline\r\nlist: [A, B]\r\n# other key\r\nother: |\r\n  two lines\r\n  of text\r\n", "---\r\n\r\n# 正文\n尾巴"} {
		if !bytes.Contains(out, []byte(part)) {
			t.Fatalf("lost %q in %q", part, out)
		}
	}
	idx, err := Parse(out)
	if err != nil || idx.Frontmatter["title"] != "new" || idx.Frontmatter["enabled"] != true {
		t.Fatalf("%q %v", out, err)
	}
}
func TestAddFrontmatterAfterBOM(t *testing.T) {
	raw := []byte("\ufeff# 正文\r\n")
	out, err := UpdateFrontmatter(raw, map[string]json.RawMessage{"flag": json.RawMessage(`true`)}, nil)
	if err != nil || !bytes.HasPrefix(out, []byte("\ufeff---\r\n")) || !bytes.HasSuffix(out, raw[3:]) {
		t.Fatalf("%q %v", out, err)
	}
}

func TestLevelSixPatchPreservesSibling(t *testing.T) {
	raw := []byte("##### P\r\n###### 同名\r\nold\r\n```md\r\n###### ignored\r\n```\r\n###### 同名\r\nkeep\r\n")
	idx, err := Parse(raw)
	if err != nil || len(idx.Sections) != 3 {
		t.Fatalf("outline: %+v %v", idx, err)
	}
	id := idx.Sections[2].ID
	got, err := idx.ReadSection(id)
	if err != nil || string(got) != "###### 同名\r\nkeep\r\n" {
		t.Fatalf("read: %q %v", got, err)
	}
	result, err := PatchSection(raw, id, "replace_body", "changed")
	if err != nil || !bytes.Equal(result, bytes.Replace(raw, []byte("keep"), []byte("changed"), 1)) {
		t.Fatalf("patch: %q %v", result, err)
	}
}
