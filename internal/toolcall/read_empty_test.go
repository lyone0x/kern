package toolcall

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/appstate"
)

func TestReadRangeEmptyAndMissingFinalNewline(t *testing.T) {
	for _, raw := range []string{"", "\ufeff", "one", "one\n", "one\r\ntwo"} {
		root := t.TempDir()
		file := filepath.Join(root, "note.md")
		if e := os.WriteFile(file, []byte(raw), 0600); e != nil {
			t.Fatal(e)
		}
		n := 1
		if raw == "one\r\ntwo" {
			n = 2
		}
		result, e := readCommand(appstate.Config{Roots: []string{root}}, []string{"doc", "read", "--path", file, "--line-end", "999999"}, "online")
		if e != nil {
			t.Fatal(e)
		}
		data := result.(map[string]any)
		if data["content"] != raw || data["total_lines"] != n || data["line_end"] != n {
			t.Fatal(data)
		}
	}
}
