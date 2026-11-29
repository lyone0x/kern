//go:build !windows

package watcher

import "context"

func watchAttributes(ctx context.Context, root string, emit func(string), report func(error)) (*attributeWatch, error) {
	return &attributeWatch{close: func() {}, done: make(chan struct{})}, nil
}
