//go:build !windows

package platform

import "os"

func publishNewFile(from, to string) error { return os.Link(from, to) }
func replaceFile(from, to string) error    { return os.Rename(from, to) }
func isSharingError(err error) bool        { return false }
