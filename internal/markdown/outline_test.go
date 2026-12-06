package markdown

import "testing"

func TestOutlineUsesSourceRanges(t *testing.T) {
	input := "\ufeff---\r\ntitle: 笔记\r\n# not a section\r\n---\r\n# 项目\r\n```md\r\n## 示例\r\n```\r\n## 进度\r\n第一稿\r\n## 进度\r\n第二稿\r\n\r\n收尾\r\n====\r\n#"
	idx, err := Parse([]byte(input))
	if err != nil {
		t.Fatal(err)
	}
	if got := idx.Frontmatter["title"]; got != "笔记" {
		t.Fatal(got)
	}
	sections := idx.Sections
	if len(sections) != 5 || sections[0].StartLine != 5 || sections[0].EndLine != 13 || sections[3].StartLine != 14 || sections[4].StartLine != 16 {
		t.Fatalf("%+v", sections)
	}
	got, err := idx.ReadSection("sec:项目/进度#2")
	if err != nil || string(got) != "## 进度\r\n第二稿\r\n\r\n" {
		t.Fatalf("%q %v", got, err)
	}
	if _, err := idx.ReadSection("sec:missing#1"); err == nil {
		t.Fatal("missing section accepted")
	}
}

func TestSectionIDsDoNotCollideWithSeparators(t *testing.T) {
	idx, err := Parse([]byte("# A/B\n# A\n## B\n### C#1\n"))
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, s := range idx.Sections {
		if seen[s.ID] {
			t.Fatal(s.ID)
		}
		seen[s.ID] = true
	}
}

func TestDeepSectionsExcludeTOMLProperties(t *testing.T) {
	properties := "\ufeff+++\r\ntitle = 'Note'\r\n###### not a section\r\n+++\r\n"
	raw := []byte(properties + "##### Real\r\n###### Child\r\nbody\r\n")
	idx, err := Parse(raw)
	if err != nil || len(idx.Sections) != 2 || idx.Sections[0].StartLine != 5 || idx.Sections[1].Title != "Child" {
		t.Fatalf("unexpected outline: %+v, %v", idx, err)
	}
	patched, err := PatchSection(raw, idx.Sections[1].ID, "replace_body", "new")
	if err != nil || string(patched) != properties+"##### Real\r\n###### Child\r\nnew\r\n" {
		t.Fatalf("properties changed: %q, %v", patched, err)
	}
}

func TestOpeningThematicBreakIsNotMetadata(t *testing.T) {
	idx, err := Parse([]byte("---\n正文\n\n# 真实标题\n"))
	if err != nil || len(idx.Sections) != 1 || idx.Frontmatter != nil {
		t.Fatalf("%+v %v", idx, err)
	}
}
