package main

import (
	"errors"
	"testing"
)

func TestDialogResult(t *testing.T) {
	path, err := dialogResult("", errors.New("cancelled by user"))
	if path != "" || err != nil {
		t.Fatalf("cancellation: %q %v", path, err)
	}
	if _, err := dialogResult("", errors.New("access denied")); err == nil {
		t.Fatal("real error swallowed")
	}
	path, err = dialogResult(`C:\Notes\draft.md`, nil)
	if err != nil || path != `C:\Notes\draft.md` {
		t.Fatal(path, err)
	}
}
