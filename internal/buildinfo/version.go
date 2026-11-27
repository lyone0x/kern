// Package buildinfo supplies the version shared by both native entry points.
package buildinfo

// Version is injected by scripts/build.ps1 from a validated tag or package.json.
var Version = "dev"
