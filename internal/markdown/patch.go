package markdown

import (
	"bytes"
	"regexp"
	"strings"

	"github.com/lyone0x/kern/internal/errs"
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

// PatchSection replaces the same complete subtree returned by ReadSection.
// Direct-body edits are explicit; rename changes only the heading text.
// Container headings remain read-only, since splicing top-level Markdown could
// break their surrounding list or quote.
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
			start, end = after(s.StartLine-1), after(s.EndLine)
			// The BOM belongs to the document, even when ReadSection includes it.
			if start == 0 && bytes.HasPrefix(raw, []byte("\ufeff")) {
				start = 3
				content = strings.TrimPrefix(content, "\ufeff")
			}
			if strings.HasPrefix(content, "\ufeff") {
				return nil, errs.New("INVALID_ARGUMENT", "BOM 只能保留在原文档开头，不能插入章节正文。", nil)
			}
			insert, e := Parse([]byte(content))
			if e != nil {
				return nil, e
			}
			if len(insert.Sections) == 0 || insert.Sections[0].StartLine != 1 || insert.Sections[0].Level != s.Level || insert.Sections[0].inContainer {
				return nil, errs.New("INVALID_ARGUMENT", "replace 须包含目标同级标题及完整子章节；仅替换直属正文请用 replace_body，仅改标题请用 rename。", map[string]any{"required_level": s.Level})
			}
			for _, child := range insert.Sections[1:] {
				if child.Level <= s.Level {
					return nil, errs.New("INVALID_ARGUMENT", "replace 内容只能包含一个目标章节及其子章节，不能包含同级或上级章节。", nil)
				}
			}
			if bytes.Equal(raw[start:end], []byte(content)) {
				return bytes.Clone(raw), nil
			}
		case "replace_body":
		case "append":
			start = end
		case "rename":
			return renameHeading(raw, idx, s, content)
		case "insert_after":
			start = after(s.EndLine)
			end = start
			insert, e := Parse([]byte(content))
			if e != nil {
				return nil, e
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
			if start > 0 && raw[start-1] != '\n' && !(start == 3 && bytes.HasPrefix(raw, []byte("\ufeff"))) {
				content = nl + content
			}
			if (end < len(raw) || bytes.HasSuffix(raw, []byte{'\n'})) && !strings.HasSuffix(content, "\n") {
				content += nl
			}
		}
		result := splice(raw, start, end, []byte(content))
		if op == "replace" {
			if err := preserveFollowingSections(idx, s, start, end, content, result); err != nil {
				return nil, err
			}
		}
		return result, nil
	}
	return nil, errs.New("SECTION_NOT_FOUND", "章节不存在，请重新读取大纲。", id)
}

// Goldmark has already identified this heading. These patterns preserve its
// original ATX delimiter/spacing, not a second Markdown recognition grammar.
var atxTitle = regexp.MustCompile(`^( {0,3}#{1,6})([\t ]*)(.*)$`)
var atxClosing = regexp.MustCompile(`[\t ]+#+[\t ]*$`)
var headingPrefix = regexp.MustCompile(`^#{1,6}([\t ]|$)`)

func renameHeading(raw []byte, idx *Outline, s Section, title string) ([]byte, error) {
	if strings.TrimSpace(title) == "" || strings.ContainsAny(title, "\r\n\x00\ufeff") {
		return nil, errs.New("INVALID_ARGUMENT", "rename 的 content 须为非空单行标题文字，不含 # 前缀或换行。", nil)
	}
	title = strings.TrimSpace(title)
	if headingPrefix.MatchString(title) {
		return nil, errs.New("INVALID_ARGUMENT", "rename 只传标题文字；完整 Markdown 标题请使用 replace。", nil)
	}
	start := idx.starts[s.StartLine-1]
	if start == 0 && bytes.HasPrefix(raw, []byte("\ufeff")) {
		start = 3
	}
	end := len(raw)
	if s.StartLine < len(idx.starts) {
		end = idx.starts[s.StartLine]
	}
	line := strings.TrimRight(string(raw[start:end]), "\r\n")
	end = start + len(line) // preserve the exact original newline and all body bytes
	var replacement string
	if s.headingEnd == s.StartLine {
		parts := atxTitle.FindStringSubmatch(line)
		if parts == nil {
			return nil, errs.New("UNSUPPORTED_SECTION", "无法安全定位标题文字，请使用完整章节 replace。", s.ID)
		}
		spacing := parts[2]
		if spacing == "" {
			spacing = " "
		}
		tail := atxClosing.FindString(parts[3])
		// In an empty heading such as '# ##', the delimiter separator was
		// consumed as opening spacing. Retain the closing hashes explicitly.
		if strings.Trim(parts[3], "#\t ") == "" && strings.Contains(parts[3], "#") {
			tail = " " + parts[3]
		}
		if tail == "" {
			tail = parts[3][len(strings.TrimRight(parts[3], "\t ")):]
		}
		replacement = parts[1] + spacing + title + tail
	} else {
		if s.headingEnd != s.StartLine+1 {
			return nil, errs.New("UNSUPPORTED_SECTION", "多行 Setext 标题请使用完整章节 replace。", s.ID)
		}
		left := line[:len(line)-len(strings.TrimLeft(line, "\t "))]
		right := line[len(strings.TrimRight(line, "\t ")):]
		replacement = left + title + right
	}
	headingEnd := len(raw)
	if s.headingEnd < len(idx.starts) {
		headingEnd = idx.starts[s.headingEnd]
	}
	header := append([]byte(replacement), raw[end:headingEnd]...)
	parsed, e := Parse(header)
	if e != nil || len(parsed.Sections) != 1 || parsed.Sections[0].Level != s.Level || parsed.Sections[0].StartLine != 1 || parsed.Sections[0].Title != strings.Join(strings.Fields(title), " ") {
		return nil, errs.New("INVALID_ARGUMENT", "新标题必须保持原标题级别和单行结构。", nil)
	}
	return splice(raw, start, end, []byte(replacement)), nil
}
