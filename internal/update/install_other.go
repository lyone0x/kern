//go:build !windows

package update

func InstallationKind(string) string { return "standalone" }
