// Package frontend embeds the desktop frontend produced by npm run build:desktop.
package frontend

import "embed"

//go:embed all:dist
var Assets embed.FS
