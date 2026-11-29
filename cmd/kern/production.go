//go:build production

package main

import "github.com/lyone0x/kern/internal/update"

func debugInstallKey(int) string                                { return `Software\Kern\Setup` }
func debugUpdateOptions(o update.Options, _ int) update.Options { return o }
func debugBrowserArgs(int) []string                             { return nil }
