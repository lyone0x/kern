// Package update discovers and verifies complete published Kern packages.
package update

import (
	"encoding/hex"
	"net/url"
	"strings"

	"github.com/lyone0x/kern/internal/errs"
	"golang.org/x/mod/semver"
)

const repository = "lyone0x/kern"
const releaseAPI = "https://api.github.com/repos/" + repository + "/releases/latest"
const maxPackageBytes int64 = 512 << 20

type Release struct {
	Tag        string  `json:"tag_name"`
	Draft      bool    `json:"draft"`
	Prerelease bool    `json:"prerelease"`
	URL        string  `json:"html_url"`
	Assets     []Asset `json:"assets"`
}
type Asset struct {
	Name        string `json:"name"`
	Size        int64  `json:"size"`
	Digest      string `json:"digest"`
	URL         string `json:"browser_download_url"`
	ContentType string `json:"content_type"`
}
type Candidate struct {
	Version    string `json:"version"`
	Name       string `json:"name"`
	Size       int64  `json:"size"`
	Digest     string `json:"digest"`
	URL        string `json:"-"`
	ReleaseURL string `json:"releaseURL"`
}

func version(v string) string {
	if !strings.HasPrefix(v, "v") {
		v = "v" + v
	}
	return v
}
func SelectRelease(r Release, current, kind, arch string) (*Candidate, error) {
	v := version(current)
	if !semver.IsValid(v) {
		return nil, errs.New("UPDATE_VERSION", "当前构建没有可比较的版本号。", nil)
	}
	if !semver.IsValid(r.Tag) || semver.Canonical(r.Tag) != r.Tag {
		return nil, errs.New("UPDATE_RESPONSE", "发行版本号无效。", nil)
	}
	if r.Draft || r.Prerelease || semver.Prerelease(r.Tag) != "" || semver.Compare(r.Tag, v) <= 0 {
		return nil, nil
	}
	if arch != "amd64" {
		return nil, errs.New("UPDATE_PLATFORM", "此平台尚无可用更新包。", nil)
	}
	suffix := "portable.zip"
	if kind == "installed" {
		suffix = "setup.exe"
	}
	name := "Kern-" + strings.TrimPrefix(r.Tag, "v") + "-windows-" + arch + "-" + suffix
	var asset *Asset
	for _, a := range r.Assets {
		if a.Name == name {
			if asset != nil {
				return nil, errs.New("UPDATE_RESPONSE", "更新包记录重复，未下载。", nil)
			}
			value := a
			asset = &value
		}
	}
	if asset == nil {
		return nil, errs.New("UPDATE_ASSET", "此版本未提供匹配的完整更新包。", nil)
	}
	expected := "https://github.com/" + repository + "/releases/download/" + r.Tag + "/" + name
	if asset.URL != expected || r.URL != "https://github.com/"+repository+"/releases/tag/"+r.Tag {
		return nil, errs.New("UPDATE_SOURCE", "更新来源不匹配，未下载。", nil)
	}
	digest := strings.TrimPrefix(asset.Digest, "sha256:")
	raw, e := hex.DecodeString(digest)
	if !strings.HasPrefix(asset.Digest, "sha256:") || e != nil || len(raw) != 32 || asset.Size <= 0 || asset.Size > maxPackageBytes {
		return nil, errs.New("UPDATE_VERIFY", "更新包缺少有效大小或 SHA-256 摘要。", nil)
	}
	return &Candidate{strings.TrimPrefix(r.Tag, "v"), name, asset.Size, strings.ToLower(asset.Digest), asset.URL, r.URL}, nil
}
func safeURL(raw string, metadata bool) bool {
	u, e := url.Parse(raw)
	if e != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" || u.Fragment != "" {
		return false
	}
	if metadata {
		return raw == releaseAPI
	}
	switch strings.ToLower(u.Host) {
	case "github.com":
		return strings.HasPrefix(u.Path, "/"+repository+"/releases/download/")
	case "release-assets.githubusercontent.com", "objects.githubusercontent.com":
		return true
	}
	return false
}
