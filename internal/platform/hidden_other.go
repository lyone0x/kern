//go:build !windows

package platform

import "io/fs"

func Hidden(info fs.FileInfo) bool { return false }
