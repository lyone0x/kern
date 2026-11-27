package appstate_test

import (
	"context"
	"github.com/lyone0x/kern/internal/appstate"
	"os"
	"path/filepath"
	"testing"
)

func TestConfigAndSessionRemainSeparateAndSurviveRestart(t *testing.T) {
	root := t.TempDir()
	store, err := appstate.New(root)
	if err != nil {
		t.Fatal(err)
	}
	config, err := store.LoadConfig()
	if err != nil || config.Theme != "light" {
		t.Fatalf("defaults: %+v %v", config, err)
	}
	config.Theme = "dark"
	if err = store.UpdateConfig(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(filepath.Join(root, "config.json"))
	if err = store.SaveSession(context.Background(), appstate.Session{Tabs: []string{"C:\\Notes\\a.md"}, ActivePath: "C:\\Notes\\a.md", LeftOpen: true, LeftWidth: 236, RightWidth: 210, Window: appstate.Window{Width: 1280, Height: 820}}); err != nil {
		t.Fatal(err)
	}
	after, _ := os.ReadFile(filepath.Join(root, "config.json"))
	if string(before) != string(after) {
		t.Fatal("saving session rewrites config")
	}
	restarted, _ := appstate.New(root)
	got, err := restarted.LoadSession()
	if err != nil || len(got.Tabs) != 1 || got.ActivePath != "C:\\Notes\\a.md" {
		t.Fatalf("session lost: %+v %v", got, err)
	}
	if err = os.WriteFile(filepath.Join(root, "config.json"), []byte("{broken"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = restarted.LoadConfig(); err == nil {
		t.Fatal("corrupt config must not silently reset")
	}
}
