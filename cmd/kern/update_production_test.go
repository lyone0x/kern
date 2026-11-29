//go:build production

package main

import (
	"github.com/lyone0x/kern/internal/update"
	"testing"
)

func TestProductionIgnoresUpdateFixture(t *testing.T) {
	t.Setenv("KERN_TEST_UPDATE_ENDPOINT", "http://127.0.0.1:9876")
	t.Setenv("KERN_TEST_UPDATE_KIND", "installed")
	original := update.Options{Current: "0.3.0", Kind: "portable", Arch: "amd64"}
	result := debugUpdateOptions(original, 9225)
	if result.Client != nil || result.Kind != "portable" {
		t.Fatal("production accepts fixture", result)
	}
}
