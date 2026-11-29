package update

import (
	"strings"
	"testing"
)

func releaseFixture(tag, kind string) Release {
	name := "Kern-" + strings.TrimPrefix(tag, "v") + "-windows-amd64-" + kind
	return Release{Tag: tag, URL: "https://github.com/lyone0x/kern/releases/tag/" + tag, Assets: []Asset{{Name: name, Size: 123, Digest: "sha256:" + strings.Repeat("a", 64), URL: "https://github.com/lyone0x/kern/releases/download/" + tag + "/" + name}}}
}
func TestSelectStableAndExactVerifiedAsset(t *testing.T) {
	for _, tc := range []struct {
		name, tag             string
		draft, pre, available bool
	}{
		{"new", "v0.3.0", false, false, true}, {"same", "v0.2.0", false, false, false}, {"old", "v0.1.0", false, false, false}, {"prerelease flag", "v0.3.0", false, true, false}, {"prerelease tag", "v0.3.0-rc.1", false, false, false}, {"draft", "v0.3.0", true, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := releaseFixture(tc.tag, "setup.exe")
			r.Draft = tc.draft
			r.Prerelease = tc.pre
			a, e := SelectRelease(r, "0.2.0", "installed", "amd64")
			if e != nil || ((a != nil) != tc.available) {
				t.Fatalf("%+v %v", a, e)
			}
		})
	}
	r := releaseFixture("v0.3.0", "portable.zip")
	a, e := SelectRelease(r, "0.2.0", "portable", "amd64")
	if e != nil || a == nil || !strings.HasSuffix(a.Name, "portable.zip") {
		t.Fatalf("portable %+v %v", a, e)
	}
	for _, bad := range []string{"digest", "path", "host", "duplicate", "size", "type"} {
		t.Run(bad, func(t *testing.T) {
			r := releaseFixture("v0.3.0", "setup.exe")
			switch bad {
			case "digest":
				r.Assets[0].Digest = ""
			case "path":
				r.Assets[0].URL = "https://github.com/another/repo/releases/download/v0.3.0/a.exe"
			case "host":
				r.Assets[0].URL = "https://github.com.attacker.invalid/x"
			case "duplicate":
				r.Assets = append(r.Assets, r.Assets[0])
			case "size":
				r.Assets[0].Size = 0
			case "type":
				r.Assets[0].Name = "../setup.exe"
			}
			if _, e := SelectRelease(r, "0.2.0", "installed", "amd64"); e == nil {
				t.Fatal("accepted unsafe asset")
			}
		})
	}
}
