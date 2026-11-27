package agent

import (
	"cmp"
	"slices"
	"strings"
	"time"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/sergi/go-diff/diffmatchpatch"
)

type span struct {
	start, end int
	text       string
}

// Compute exact edits against the SAME base. Never fuzzy-apply a patch to a draft.
func edits(base, next string) []span {
	d := diffmatchpatch.New()
	d.DiffTimeout = 300 * time.Millisecond
	changes := d.DiffMain(base, next, true)
	var out []span
	pos := 0
	var pending *span
	for _, x := range changes {
		if x.Type == diffmatchpatch.DiffEqual {
			pending = nil
			pos += len(x.Text)
			continue
		}
		if pending == nil {
			out = append(out, span{start: pos, end: pos})
			pending = &out[len(out)-1]
		}
		if x.Type == diffmatchpatch.DiffDelete {
			pos += len(x.Text)
			pending.end = pos
		} else {
			pending.text += x.Text
		}
	}
	return out
}
func MergeDraft(base, human, proposal string) (string, error) {
	if human == proposal || base == proposal {
		return human, nil
	}
	if human == base {
		return proposal, nil
	}
	if len(base)+len(human)+len(proposal) > 16<<20 {
		return "", errs.New("MERGE_TOO_LARGE", "草稿过大，请手动核对建议；两个版本都已保留。", nil)
	}
	changes := append(edits(base, human), edits(base, proposal)...)
	slices.SortFunc(changes, func(a, b span) int {
		if n := cmp.Compare(a.start, b.start); n != 0 {
			return n
		}
		return cmp.Compare(a.end, b.end)
	})
	var b strings.Builder
	cursor := 0
	var prev span
	for i, e := range changes {
		if i > 0 && e == prev {
			continue
		}
		if e.start < cursor || i > 0 && e.start == prev.start {
			return "", errs.New("MERGE_CONFLICT", "同一处有不同修改。草稿与 Agent 建议均已保留。", nil)
		}
		b.WriteString(base[cursor:e.start])
		b.WriteString(e.text)
		cursor = e.end
		prev = e
	}
	b.WriteString(base[cursor:])
	return b.String(), nil
}
func editorText(raw []byte) string {
	return strings.ReplaceAll(strings.TrimPrefix(string(raw), "\ufeff"), "\r\n", "\n")
}
