package markdown

import (
	"bytes"
	"strings"

	"github.com/lyone0x/kern/internal/errs"
)

// The splice leaves later bytes untouched, but an unclosed fence or HTML block
// could still swallow their headings. Verify their source positions and shape
// in the resulting document before returning a writable candidate.
func preserveFollowingSections(before *Outline, target Section, start, end int, content string, result []byte) error {
	if end == len(before.source) {
		return nil
	}
	after, err := Parse(result)
	if err != nil {
		return err
	}
	delta := strings.Count(content, "\n") - bytes.Count(before.source[start:end], []byte{'\n'})
	byLine := make(map[int]Section, len(after.Sections))
	for _, s := range after.Sections {
		byLine[s.StartLine] = s
	}
	for _, s := range before.Sections {
		if s.StartLine <= target.EndLine {
			continue
		}
		actual, ok := byLine[s.StartLine+delta]
		if !ok || actual.Title != s.Title || actual.Level != s.Level || actual.inContainer != s.inContainer || actual.EndLine != s.EndLine+delta {
			return errs.New("INVALID_ARGUMENT", "替换内容改变了后续章节边界，请闭合代码块或 HTML 注释后重试。", map[string]any{"section_id": s.ID})
		}
	}
	return nil
}
