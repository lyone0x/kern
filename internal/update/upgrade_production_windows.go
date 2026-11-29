//go:build windows && production

package update

import "context"

func installationCheckpoint(context.Context, *InstallJob, string) error { return nil }
