package toolcall

import (
	"github.com/lyone0x/kern/internal/appstate"
	"os"
	"path/filepath"
	"testing"
)

func TestReadNormalizesOpenLineRanges(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "ranges.md")
	raw := "# A\r\none\r\ntwo\n"
	if err := os.WriteFile(file, []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	cfg := appstate.Config{Roots: []string{root}}
	for _, tc := range []struct {
		flags      []string
		start, end int
		want       string
	}{
		{[]string{"--line-start", "2"}, 2, 3, "one\r\ntwo\n"},
		{[]string{"--line-end", "2"}, 1, 2, "# A\r\none\r\n"},
		{[]string{"--line-start", "2", "--line-end", "999999"}, 2, 3, "one\r\ntwo\n"},
		{nil, 1, 3, raw},
	} {
		args := append([]string{"doc", "read", "--path", file}, tc.flags...)
		v, err := readCommand(cfg, args, "online")
		if err != nil {
			t.Errorf("%v: %v", tc.flags, err)
			continue
		}
		data := v.(map[string]any)
		if data["content"] != tc.want || data["line_start"] != tc.start || data["line_end"] != tc.end || data["total_lines"] != 3 {
			t.Errorf("%v: %+v", tc.flags, data)
		}
	}
}
