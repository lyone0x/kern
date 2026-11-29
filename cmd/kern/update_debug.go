//go:build !production

package main

import (
	"encoding/hex"
	"net/http"
	"net/url"
	"os"

	"github.com/lyone0x/kern/internal/update"
)

// Only an explicitly debug-enabled, nonproduction window can use an isolated
// loopback fixture. Published builds contain no override and never expose it.
func debugUpdateOptions(o update.Options, port int) update.Options {
	if port < 1024 || port > 65535 {
		return o
	}
	endpoint, e := url.Parse(os.Getenv("KERN_TEST_UPDATE_ENDPOINT"))
	if e != nil || endpoint.Scheme != "http" || endpoint.Hostname() != "127.0.0.1" || endpoint.User != nil {
		return o
	}
	o.Client = &http.Client{Transport: updateFixtureTransport{endpoint}}
	if kind := os.Getenv("KERN_TEST_UPDATE_KIND"); kind == "installed" || kind == "portable" {
		o.Kind = kind
	}
	return o
}

func debugInstallKey(port int) string {
	value := os.Getenv("KERN_TEST_INSTALL_SCOPE")
	if _, e := hex.DecodeString(value); e == nil && len(value) >= 8 && len(value) <= 32 && port >= 1024 && port <= 65535 {
		return `Software\KernInstallerTest\` + value
	}
	return `Software\Kern\Setup`
}

type updateFixtureTransport struct{ endpoint *url.URL }

func (t updateFixtureTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	clone := r.Clone(r.Context())
	u := *r.URL
	clone.URL = &u
	clone.URL.Scheme = t.endpoint.Scheme
	clone.URL.Host = t.endpoint.Host
	clone.Header.Set("X-Kern-Test-Origin", r.URL.Host)
	return http.DefaultTransport.RoundTrip(clone)
}
