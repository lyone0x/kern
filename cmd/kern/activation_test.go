package main

import (
	"path/filepath"
	"slices"
	"testing"
)

func TestQueuedHumanLaunchesSurviveStartupAndRefuseClosing(t *testing.T) {
	dir := t.TempDir()
	a, b := filepath.Join(dir, "A.md"), filepath.Join(dir, "游离 文件.markdown")
	var inbox openInbox
	if err := inbox.enqueue([]string{a, b, a}); err != nil {
		t.Fatal(err)
	}
	first := inbox.next(0)
	if first.ID == 0 || !slices.Equal(first.Paths, []string{a, b, a}) {
		t.Fatalf("out of order: %+v", first)
	}
	if err := inbox.beginClose(); err == nil {
		t.Fatal("discarded a launch before UI acknowledgement")
	}
	if inbox.next(0).ID != first.ID {
		t.Fatal("lost launch during frontend reload")
	}
	if err := inbox.enqueue(nil); err != nil {
		t.Fatal(err)
	}
	wake := inbox.next(first.ID)
	if wake.ID == 0 || len(wake.Paths) != 0 {
		t.Fatal("lost focus-only launch")
	}
	if inbox.next(wake.ID).ID != 0 {
		t.Fatal("duplicate activation")
	}
	if err := inbox.beginClose(); err != nil {
		t.Fatal(err)
	}
	if err := inbox.enqueue([]string{a}); err == nil {
		t.Fatal("acknowledged a file after closing")
	}
}
