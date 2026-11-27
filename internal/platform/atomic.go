package platform

import (
	"context"
	"os"
	"path/filepath"
	"time"
)

// AtomicWrite leaves the old file intact on failure and always removes its temporary file.
func AtomicWrite(ctx context.Context, path string, data []byte, mode os.FileMode) error {
	return AtomicWriteChecked(ctx, path, data, mode, nil, false)
}

// AtomicWriteChecked revalidates the caller's version at every publish attempt.
// createOnly publishes without replacing a file created by another writer.
func AtomicWriteChecked(ctx context.Context, path string, data []byte, mode os.FileMode, check func() error, createOnly bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".kern.tmp.*")
	if err != nil {
		return err
	}
	tmp := file.Name()
	defer os.Remove(tmp) // Only our private temporary file; never a user's document.
	defer file.Close()
	if err = file.Chmod(mode.Perm()); err != nil {
		return err
	}
	if _, err = file.Write(data); err != nil {
		return err
	}
	if err = file.Sync(); err != nil {
		return err
	}
	if err = file.Close(); err != nil {
		return err
	}
	return RetryRename(ctx, func() error {
		if check != nil {
			if err := check(); err != nil {
				return err
			}
		}
		if createOnly {
			return publishNewFile(tmp, path)
		}
		return replaceFile(tmp, path)
	})
}

// RetryRename applies the same bounded Windows sharing-lock policy to scoped writes.
func RetryRename(ctx context.Context, rename func() error) error {
	delays := []time.Duration{20 * time.Millisecond, 50 * time.Millisecond, 100 * time.Millisecond}
	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		err := rename()
		if err == nil || !isSharingError(err) || attempt == len(delays) {
			return err
		}
		timer := time.NewTimer(delays[attempt])
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
}
