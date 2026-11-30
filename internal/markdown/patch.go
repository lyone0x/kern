package markdown

import (
	"bytes"
	"github.com/lyone0x/kern/internal/errs"
	"strings"
)

func newline(raw []byte) string {
	if first := bytes.IndexByte(raw, '\n'); first > 0 && raw[first-1] == '\r' {
		return "\r\n"
	}
	return "\n"
}
func splice(raw []byte, start, stop int, insert []byte) []byte {
	out := make([]byte, 0, len(raw)-(stop-start)+len(insert))
	out = append(out, raw[:start]...)
	out = append(out, insert...)
	return append(out, raw[stop:]...)
}

// PatchSection never normalizes the rest of the file. replace and append target
// the direct body, leaving nested sections intact; insert_after adds a child
// after the complete subtree. Reject container headings rather than breaking a
// surrounding list/quote by inserting top-level Markdown into it.
func PatchSection(raw []byte, id, op, content string) ([]byte, error) {
	idx, err := Parse(raw)
	if err != nil {
		return nil, err
	}
	after := func(line int) int {
		if line >= len(idx.starts) {
			return len(raw)
		}
		return idx.starts[line]
	}
	for i, s := range idx.Sections {
		if s.ID != id {
			continue
		}
		if s.inContainer {
			return nil, errs.New("UNSUPPORTED_SECTION", "嵌套列表或引用中的标题不支持局部写入。", id)
		}
		start, end := after(s.headingEnd), after(s.EndLine)
		if i+1 < len(idx.Sections) && idx.Sections[i+1].StartLine <= s.EndLine {
			end = after(idx.Sections[i+1].StartLine - 1)
		}
		switch op {
		case "replace":
		case "append":
			start = end
		case "insert_after":
			start = after(s.EndLine)
			end = start
			insert, err := Parse([]byte(content))
			if err != nil {
				return nil, err
			}
			if len(insert.Sections) == 0 || insert.Sections[0].StartLine != 1 || insert.Sections[0].Level != s.Level+1 {
				return nil, errs.New("INVALID_ARGUMENT", "insert_after 的内容必须以目标的下一级标题开始（最多 H6）。", nil)
			}
			for _, child := range insert.Sections {
				if child.Level <= s.Level {
					return nil, errs.New("INVALID_ARGUMENT", "插入内容不能包含父级或同级标题。", nil)
				}
			}
		default:
			return nil, errs.New("INVALID_ARGUMENT", "未知章节操作。", op)
		}
		if content != "" {
			nl := newline(raw)
			content = strings.ReplaceAll(strings.ReplaceAll(content, "\r\n", "\n"), "\n", nl)
			if start > 0 && raw[start-1] != '\n' {
				content = nl + content
			}
			if (end < len(raw) || bytes.HasSuffix(raw, []byte{'\n'})) && !strings.HasSuffix(content, "\n") {
				content += nl
			}
		}
		return splice(raw, start, end, []byte(content)), nil
	}
	return nil, errs.New("SECTION_NOT_FOUND", "章节不存在，请重新读取大纲。", id)
}
