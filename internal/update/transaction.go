package update

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

const installedManifest = "installed-files.json"

// Legacy CLI and installer names remain accepted only for old backup manifests.
var ownedFiles = []string{"kern.exe", "kern-cli.exe", "uninstall.exe", "LICENSE", "skills/kern/SKILL.md", "skills/kern/SKILL.zn.md", "integrations/install-agent.ps1", "guide/AGENT_SETUP.md", "guide/AGENT_SETUP.en.md", "guide/RELEASE_NOTES.md", "guide/RELEASE_NOTES.en.md", installedManifest}

type backupFile struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
	Hash string `json:"hash"`
}
type InstallationBackup struct {
	Directory string       `json:"directory"`
	Files     []backupFile `json:"files"`
	work      string
}

func owned(name string) bool { return slices.Contains(ownedFiles, name) }
func WriteInstalledManifest(ctx context.Context, dir string, names []string) error {
	for _, name := range names {
		if !owned(name) {
			return errs.New("UPDATE_MANIFEST", "安装文件清单包含非程序文件。", nil)
		}
	}
	raw, e := json.Marshal(names)
	if e != nil {
		return e
	}
	return platform.AtomicWrite(ctx, filepath.Join(dir, installedManifest), raw, 0600)
}
func readInstalledManifest(root *os.Root) ([]string, error) {
	f, e := root.Open(installedManifest)
	if e != nil {
		return nil, e
	}
	defer f.Close()
	raw, e := readResponse(f, 16<<10)
	if e != nil {
		return nil, e
	}
	var names []string
	if e = json.Unmarshal(raw, &names); e != nil {
		return nil, errs.New("UPDATE_MANIFEST", "安装文件清单损坏，未更新。", nil)
	}
	seen := map[string]bool{}
	for _, name := range names {
		if !owned(name) || seen[name] {
			return nil, errs.New("UPDATE_MANIFEST", "安装文件清单无效，未更新。", nil)
		}
		seen[name] = true
	}
	if !seen[installedManifest] {
		names = append(names, installedManifest)
	}
	return names, nil
}
func installationRoot(dir string) (*os.Root, error) {
	actual, e := platform.Canonical(dir)
	if e != nil {
		return nil, e
	}
	if platform.Key(actual) != platform.Key(filepath.Clean(dir)) {
		return nil, errs.New("UPDATE_PATH", "程序目录不能指向其他位置。", nil)
	}
	return os.OpenRoot(actual)
}
func BackupInstallation(ctx context.Context, dir, work string) (*InstallationBackup, error) {
	if e := ctx.Err(); e != nil {
		return nil, e
	}
	root, e := installationRoot(dir)
	if e != nil {
		return nil, e
	}
	defer root.Close()
	names, e := readInstalledManifest(root)
	if e != nil {
		return nil, e
	}
	backup := &InstallationBackup{Directory: dir, work: work}
	target := filepath.Join(work, "backup")
	if e = os.Mkdir(target, 0700); e != nil {
		return nil, e
	}
	dest, e := os.OpenRoot(target)
	if e != nil {
		return nil, e
	}
	defer dest.Close()
	var size int64
	for _, name := range names {
		file, e := root.Open(name)
		if e != nil {
			return nil, e
		}
		info, e := file.Stat()
		if e != nil {
			file.Close()
			return nil, e
		}
		if !info.Mode().IsRegular() || info.Size() > maxPackageBytes {
			file.Close()
			return nil, errs.New("UPDATE_BACKUP", "程序文件无法备份，未更新。", nil)
		}
		size += info.Size()
		if size > 1<<30 {
			file.Close()
			return nil, errs.New("UPDATE_BACKUP", "程序备份超过容量，未更新。", nil)
		}
		if e = dest.MkdirAll(filepath.Dir(name), 0700); e != nil {
			file.Close()
			return nil, e
		}
		hash := sha256.New()
		e = copyAtomic(ctx, dest, name, io.TeeReader(file, hash), info.Size())
		file.Close()
		if e != nil {
			return nil, e
		}
		backup.Files = append(backup.Files, backupFile{Name: name, Size: info.Size(), Hash: fmt.Sprintf("sha256:%x", hash.Sum(nil))})
	}
	raw, e := json.Marshal(backup)
	if e != nil {
		return nil, e
	}
	if e = platform.AtomicWrite(ctx, filepath.Join(work, "backup.json"), raw, 0600); e != nil {
		return nil, e
	}
	return backup, nil
}
func copyAtomic(ctx context.Context, root *os.Root, name string, reader io.Reader, size int64) error {
	tmp := filepath.Join(filepath.Dir(name), ".kern-update-"+rand.Text()+".tmp")
	file, e := root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if e != nil {
		return e
	}
	defer root.Remove(tmp)
	defer file.Close()
	buffer := make([]byte, 128<<10)
	var total int64
	for {
		if e = ctx.Err(); e != nil {
			return e
		}
		n, readErr := reader.Read(buffer)
		if n > 0 {
			total += int64(n)
			if total > size {
				return errs.New("UPDATE_BACKUP", "备份期间程序文件发生变化。", nil)
			}
			if _, e = file.Write(buffer[:n]); e != nil {
				return e
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return readErr
		}
	}
	if total != size {
		return errs.New("UPDATE_BACKUP", "程序备份不完整。", nil)
	}
	if e = file.Sync(); e != nil {
		return e
	}
	if e = file.Close(); e != nil {
		return e
	}
	return platform.RetryRename(ctx, func() error { return root.Rename(tmp, name) })
}
func loadBackup(work string) (*InstallationBackup, error) {
	raw, e := os.ReadFile(filepath.Join(work, "backup.json"))
	if e != nil {
		return nil, e
	}
	var backup InstallationBackup
	if len(raw) > 64<<10 || json.Unmarshal(raw, &backup) != nil {
		return nil, errs.New("UPDATE_BACKUP", "恢复清单损坏，备份已保留。", nil)
	}
	seen := map[string]bool{}
	for _, f := range backup.Files {
		if !owned(f.Name) || seen[f.Name] || f.Size < 0 || f.Size > maxPackageBytes || !strings.HasPrefix(f.Hash, "sha256:") {
			return nil, errs.New("UPDATE_BACKUP", "恢复文件清单无效。", nil)
		}
		seen[f.Name] = true
	}
	if len(backup.Files) == 0 {
		return nil, errs.New("UPDATE_BACKUP", "恢复文件清单为空。", nil)
	}
	backup.work = work
	return &backup, nil
}
func (b *InstallationBackup) Restore(ctx context.Context) error {
	root, e := installationRoot(b.Directory)
	if e != nil {
		return e
	}
	defer root.Close()
	source, e := os.OpenRoot(filepath.Join(b.work, "backup"))
	if e != nil {
		return e
	}
	defer source.Close()
	// Check every immutable backup before changing any installed file.
	for _, entry := range b.Files {
		f, e := source.Open(entry.Name)
		if e != nil {
			return e
		}
		hash := sha256.New()
		n, e := io.Copy(hash, io.LimitReader(f, entry.Size+1))
		f.Close()
		if e != nil {
			return e
		}
		if n != entry.Size || fmt.Sprintf("sha256:%x", hash.Sum(nil)) != entry.Hash {
			return errs.New("UPDATE_BACKUP", "旧版备份校验失败，文件已保留。", nil)
		}
	}
	for _, entry := range b.Files {
		if current, openErr := root.Open(entry.Name); openErr == nil {
			hash := sha256.New()
			n, readErr := io.Copy(hash, io.LimitReader(current, entry.Size+1))
			current.Close()
			if readErr == nil && n == entry.Size && fmt.Sprintf("sha256:%x", hash.Sum(nil)) == entry.Hash {
				continue
			}
		}
		if e = root.MkdirAll(filepath.Dir(entry.Name), 0700); e != nil {
			return e
		}
		f, e := source.Open(entry.Name)
		if e != nil {
			return e
		}
		e = copyAtomic(ctx, root, entry.Name, f, entry.Size)
		f.Close()
		if e != nil {
			return e
		}
	}
	return nil
}
