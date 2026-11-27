//go:build !production

package main

import "fmt"

func debugBrowserArgs(port int) []string {
	if port < 1024 || port > 65535 {
		return nil
	}
	return []string{fmt.Sprintf("--remote-debugging-port=%d", port), "--remote-debugging-address=127.0.0.1"}
}
