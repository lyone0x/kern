package watcher

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/lyone0x/kern/internal/errs"
)

func TestLargeDiscoveryIsBoundedAndCancellable(t *testing.T) {
	if testing.Short() {
		t.Skip("large directory fixture")
	}
	root := t.TempDir()
	for n := 0; n < maxWatches+10; n++ {
		if err := os.Mkdir(filepath.Join(root, fmt.Sprintf("dir-%05d", n)), 0700); err != nil {
			t.Fatal(err)
		}
	}
	before := runtime.NumGoroutine()
	started := time.Now()
	paths, err := watchDirectories(scanRequest{ctx: t.Context(), roots: []string{root}})
	var appErr *errs.AppError
	if err == nil || !errors.As(err, &appErr) || appErr.Code != "RESOURCE_LIMIT" {
		t.Fatalf("missing resource limit: %v", err)
	}
	if len(paths) > maxWatches {
		t.Fatalf("unbounded watch count: %d", len(paths))
	}
	t.Logf("discovered %d bounded directories in %s, goroutine delta %d", len(paths), time.Since(started), runtime.NumGoroutine()-before)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err = watchDirectories(scanRequest{ctx: ctx, roots: []string{root}}); !errors.Is(err, context.Canceled) {
		t.Fatal("cancellation ignored", err)
	}
}
