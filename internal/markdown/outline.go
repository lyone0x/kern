// Package markdown locates sections in the original UTF-8 bytes. It never renders
// or serializes a document to obtain a section.
package markdown

import (
	"fmt"
	"sort"
	"strings"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
	"gopkg.in/yaml.v3"
)

type Section struct {
	ID          string `json:"section_id"`
	Title       string `json:"title"`
	Level       int    `json:"level"`
	StartLine   int    `json:"startLine"`
	EndLine     int    `json:"endLine"`
	headingEnd  int    // last line of the heading itself (including a Setext underline)
	inContainer bool
}
type Outline struct {
	Frontmatter map[string]any `json:"frontmatter"`
	Sections    []Section      `json:"sections"`
	source      []byte
	starts      []int
}

// Goldmark omits text segments for an empty ATX heading. Retain the source
// position at recognition time without implementing a second heading grammar.
type locatedATX struct{ parser.BlockParser }

func (p locatedATX) Open(parent ast.Node, reader text.Reader, ctx parser.Context) (ast.Node, parser.State) {
	_, seg := reader.PeekLine()
	node, state := p.BlockParser.Open(parent, reader, ctx)
	if node != nil {
		node.SetAttributeString("kern:offset", seg.Start)
	}
	return node, state
}

type locatedSetext struct{ parser.BlockParser }

func (p locatedSetext) Open(parent ast.Node, reader text.Reader, ctx parser.Context) (ast.Node, parser.State) {
	_, seg := reader.PeekLine()
	n, state := p.BlockParser.Open(parent, reader, ctx)
	if n != nil {
		n.SetAttributeString("kern:underline", seg.Start)
	}
	return n, state
}

var engine = goldmark.New(goldmark.WithParserOptions(parser.WithBlockParsers(util.Prioritized(locatedATX{parser.NewATXHeadingParser()}, 599), util.Prioritized(locatedSetext{parser.NewSetextHeadingParser()}, 99))))
var escapeID = strings.NewReplacer("~", "~0", "/", "~1", "#", "~2")

func lineStarts(raw []byte) []int {
	starts := []int{0}
	for i, c := range raw {
		if c == '\n' && i+1 < len(raw) {
			starts = append(starts, i+1)
		}
	}
	return starts
}

// LineCount uses the same source-line convention as outlines and ReadLines:
// a trailing newline terminates a line; an empty document has one empty line.
func LineCount(raw []byte) int { return len(lineStarts(raw)) }

// ReadLines returns an inclusive, 1-based range and preserves the original terminators.
func ReadLines(raw []byte, start, end int) ([]byte, error) {
	return sliceLines(raw, lineStarts(raw), start, end)
}
func sliceLines(raw []byte, starts []int, start, end int) ([]byte, error) {
	if start < 1 || end < start || end > len(starts) {
		return nil, errs.New("INVALID_RANGE", "行范围超出文档。", nil)
	}
	stop := len(raw)
	if end < len(starts) {
		stop = starts[end]
	}
	return raw[starts[start-1]:stop], nil
}
func Parse(raw []byte) (*Outline, error) {
	idx := &Outline{Sections: []Section{}, source: raw, starts: lineStarts(raw)}
	start, stop, offset, hasMetadata := metadataBounds(raw, "---")
	if hasMetadata {
		if err := yaml.Unmarshal(raw[start:stop], &idx.Frontmatter); err != nil {
			return nil, errs.New("INVALID_FRONTMATTER", "文档元数据不是有效的 YAML 映射。", err.Error())
		}
	} else {
		// The structured metadata API is YAML-only. TOML is opaque here:
		// skip its original bytes so comments never become writable sections.
		_, _, offset, _ = metadataBounds(raw, "+++")
	}
	body := raw[offset:]
	root := engine.Parser().Parse(text.NewReader(body))
	var stack []int
	counts := map[string]int{}
	_ = ast.Walk(root, func(n ast.Node, enter bool) (ast.WalkStatus, error) {
		h, ok := n.(*ast.Heading)
		if !enter || !ok {
			return ast.WalkContinue, nil
		}
		pos := 0
		if mark, ok := h.AttributeString("kern:offset"); ok {
			pos = mark.(int)
		} else {
			pos = h.Lines().At(0).Start
		}
		start := sort.Search(len(idx.starts), func(i int) bool { return idx.starts[i] > offset+pos })
		for len(stack) > 0 && idx.Sections[stack[len(stack)-1]].Level >= h.Level {
			idx.Sections[stack[len(stack)-1]].EndLine = start - 1
			stack = stack[:len(stack)-1]
		}
		title := strings.Join(strings.Fields(string(h.Text(body))), " ")
		names := make([]string, 0, len(stack)+1)
		for _, j := range stack {
			names = append(names, escapeID.Replace(idx.Sections[j].Title))
		}
		key := strings.Join(append(names, escapeID.Replace(title)), "/")
		counts[key]++
		stack = append(stack, len(idx.Sections))
		headingEnd := start
		if mark, ok := h.AttributeString("kern:underline"); ok {
			headingEnd = sort.Search(len(idx.starts), func(i int) bool { return idx.starts[i] > offset+mark.(int) })
		}
		idx.Sections = append(idx.Sections, Section{ID: fmt.Sprintf("sec:%s#%d", key, counts[key]), Title: title, Level: h.Level, StartLine: start, EndLine: len(idx.starts), headingEnd: headingEnd, inContainer: h.Parent() != root})
		return ast.WalkContinue, nil
	})
	return idx, nil
}
func (o *Outline) ReadSection(id string) ([]byte, error) {
	for _, s := range o.Sections {
		if s.ID == id {
			return sliceLines(o.source, o.starts, s.StartLine, s.EndLine)
		}
	}
	return nil, errs.New("SECTION_NOT_FOUND", "章节不存在，请重新读取大纲。", id)
}
