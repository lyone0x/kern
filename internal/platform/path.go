// Package platform owns filesystem paths and operating-system integration.
package platform

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/lyone0x/kern/internal/errs"
)

// Canonical resolves existing symlinks, including the parent of a new file.
func Canonical(path string) (string, error) {
	if strings.TrimSpace(path) == "" || strings.ContainsRune(path, 0) {
		return "", errs.New("INVALID_PATH", "路径不能为空。", nil)
	}
	if runtime.GOOS == "windows" && (strings.HasPrefix(path, `\\.\`) || strings.HasPrefix(path, `\\?\`) || strings.Contains(strings.TrimPrefix(filepath.ToSlash(path), filepath.VolumeName(path)), ":")) {
		return "", errs.New("INVALID_PATH", "不支持设备路径或备用数据流。", nil)
	}
	absolute, err := filepath.Abs(path)
	if err != nil {
		return "", errs.Wrap(err, "INVALID_PATH", "无法解析文件路径。")
	}
	resolved, err := filepath.EvalSymlinks(absolute)
	if err == nil {
		return filepath.Clean(resolved), nil
	}
	if !os.IsNotExist(err) {
		return "", errs.Wrap(err, "INVALID_PATH", "无法解析文件路径。")
	}
	// Resolve the nearest existing ancestor so a removed directory can still be
	// tracked for recreation. IO callers separately require an existing parent.
	parts := []string{}
	for candidate := absolute; ; candidate = filepath.Dir(candidate) {
		name := filepath.Base(candidate)
		if err = ValidateName(name); err != nil {
			return "", err
		}
		parts = append([]string{name}, parts...)
		parent := filepath.Dir(candidate)
		if parent == candidate {
			return "", errs.New("INVALID_PATH", "父目录不可用。", absolute)
		}
		resolved, err = filepath.EvalSymlinks(parent)
		if err == nil {
			return filepath.Join(append([]string{resolved}, parts...)...), nil
		}
		if !os.IsNotExist(err) {
			return "", errs.Wrap(err, "INVALID_PATH", "父目录不可用。")
		}
	}
}
func Key(path string) string {
	if runtime.GOOS == "windows" {
		return strings.ToLower(filepath.Clean(path))
	}
	return filepath.Clean(path)
}
func Within(path, root string) bool {
	relative, err := filepath.Rel(Key(root), Key(path))
	return err == nil && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator)) && !filepath.IsAbs(relative)
}
func ValidateName(name string) error {
	invalid := name == "" || name == "." || name == ".." || strings.ContainsAny(name, "<>:\"/\\|?*\x00") || strings.TrimRight(name, " .") != name
	for _, r := range name {
		if r < 32 {
			invalid = true
		}
	}
	base := strings.ToUpper(strings.SplitN(name, ".", 2)[0])
	if base == "CON" || base == "PRN" || base == "AUX" || base == "NUL" || (len(base) == 4 && (strings.HasPrefix(base, "COM") || strings.HasPrefix(base, "LPT")) && base[3] >= '1' && base[3] <= '9') {
		invalid = true
	}
	if invalid {
		return errs.New("INVALID_PATH", "名称包含 Windows 不允许的字符或保留名称。", name)
	}
	return nil
}
