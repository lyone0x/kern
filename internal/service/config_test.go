package service

import (
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/search"
	"github.com/lyone0x/kern/internal/update"
	"os"
)

func TestThemeUpdatePreservesSeparatelySavedUpdatePreference(t *testing.T) {
	store, err := appstate.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	configService := ConfigService{State: store}
	stale, err := configService.LoadConfig()
	if err != nil {
		t.Fatal(err)
	}
	manager := update.New(store, update.Options{Current: "0.2.0", Kind: "portable", Arch: "amd64"})
	defer manager.Close()
	if err = manager.SetAutomatic(false); err != nil {
		t.Fatal(err)
	}
	stale.Theme = "dark"
	if err = configService.UpdateConfig(t.Context(), stale); err != nil {
		t.Fatal(err)
	}
	restored, err := configService.LoadConfig()
	if err != nil {
		t.Fatal(err)
	}
	if restored.CheckUpdates || restored.Theme != "dark" {
		t.Fatalf("preferences overwritten: %+v", restored)
	}
}

func TestSavedSessionRefreshesRecentFilesWithoutReopeningDocuments(t *testing.T) {
	store, err := appstate.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	index := search.NewIndex(nil)
	defer index.Close()
	// This test isolates session propagation. Windows temp lives beneath hidden
	// AppData; discovery policy itself is covered by the search tests.
	index.SetShowHidden(true)
	service := ConfigService{State: store, SessionSaved: func(session appstate.Session) { index.SetRecent(session.RecentPaths) }}
	path := filepath.Join(t.TempDir(), "recent-note.md")
	if err = os.WriteFile(path, []byte("recent"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = service.SaveSession(t.Context(), appstate.Session{RecentPaths: []string{path}}); err != nil {
		t.Fatal(err)
	}
	files, err := index.QuickOpen(t.Context(), "recent-note")
	if err != nil || len(files) != 1 || files[0].Path != path {
		t.Fatalf("new recent missing: %+v %v", files, err)
	}
	if err = service.SaveSession(t.Context(), appstate.Session{}); err != nil {
		t.Fatal(err)
	}
	files, err = index.QuickOpen(t.Context(), "recent-note")
	if err != nil || len(files) != 0 {
		t.Fatalf("stale recent remained: %+v %v", files, err)
	}
}
