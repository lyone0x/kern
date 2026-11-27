// Package document reads and atomically saves versioned UTF-8 Markdown files.
package document

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

const LargeBytes = 524288
const LargeLines = 5000

type Document struct {
	ID        string `json:"id"`
	Path      string `json:"path"`
	Name      string `json:"name"`
	Content   string `json:"content"`
	Version   string `json:"version"`
	SizeBytes int64  `json:"sizeBytes"`
	ModTime   int64  `json:"modTime"`
	Newline   string `json:"newline"`
	BOM       bool   `json:"bom"`
	LargeFile bool   `json:"largeFile"`
	ReadOnly  bool   `json:"readOnly"`
}
type SaveRequest struct {
	Path            string `json:"path"`
	Content         string `json:"content"`
	ExpectedVersion string `json:"expectedVersion"`
	Force           bool   `json:"force"`
	// Newline and BOM explicitly carry source format when saving to another path.
	// An empty Newline preserves the current target's format.
	Newline string `json:"newline"`
	BOM     bool   `json:"bom"`
}
type Service struct {
	locks [64]sync.Mutex
	// Set during composition, before serving requests. Hash is of encoded disk bytes.
	BeforeWrite func(path, version string)
}

func New() *Service              { return &Service{} }
func Version(data []byte) string { return fmt.Sprintf("sha256:%x", sha256.Sum256(data)) }

func (s *Service) Open(ctx context.Context, path string) (Document, error) {
	canonical, err := platform.Canonical(path)
	if err != nil {
		return Document{}, err
	}
	return read(ctx, canonical)
}
func read(ctx context.Context, path string) (Document, error) {
	if err := ctx.Err(); err != nil {
		return Document{}, err
	}
	file, err := os.Open(path)
	if err != nil {
		return Document{}, errs.Wrap(err, "READ_FAILED", "无法读取文档。")
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return Document{}, errs.Wrap(err, "READ_FAILED", "无法读取文档信息。")
	}
	if !info.Mode().IsRegular() {
		return Document{}, errs.New("INVALID_PATH", "请选择普通文档文件。", path)
	}
	// Probe first; validate the complete UTF-8 stream before returning any content.
	// ReadFull is avoided so an incomplete multibyte rune at 8 KiB is not rejected.
	probe := make([]byte, 8192)
	n, err := file.Read(probe)
	if err != nil && err != io.EOF {
		return Document{}, errs.Wrap(err, "READ_FAILED", "读取文档未完成。")
	}
	if bytes.ContainsRune(probe[:n], 0) {
		return Document{}, errs.New("BINARY_FILE", "该文件不是 UTF-8 文本。", path)
	}
	var data bytes.Buffer
	// Keep bytes from the probe. Bound eager allocation even if file metadata is stale.
	data.Grow(int(min(info.Size(), 1<<20)))
	data.Write(probe[:n])
	buffer := make([]byte, 64*1024)
	for {
		if err = ctx.Err(); err != nil {
			return Document{}, err
		}
		n, readErr := file.Read(buffer)
		data.Write(buffer[:n])
		if readErr != nil {
			if readErr != io.EOF {
				return Document{}, errs.Wrap(readErr, "READ_FAILED", "读取文档未完成。")
			}
			break
		}
	}
	raw := data.Bytes()
	if !utf8.Valid(raw) || bytes.ContainsRune(raw, 0) {
		return Document{}, errs.New("BINARY_FILE", "该文件不是 UTF-8 文本。", path)
	}
	bom := bytes.HasPrefix(raw, []byte{0xef, 0xbb, 0xbf})
	text := strings.TrimPrefix(string(raw), "\ufeff")
	newline := "LF"
	if strings.Contains(text, "\r\n") {
		newline = "CRLF"
	}
	text = strings.ReplaceAll(text, "\r\n", "\n")
	return Document{ID: platform.Key(path), Path: path, Name: filepath.Base(path), Content: text, Version: Version(raw), SizeBytes: int64(len(raw)), ModTime: info.ModTime().UnixMilli(), Newline: newline, BOM: bom, LargeFile: len(raw) >= LargeBytes || strings.Count(text, "\n")+1 >= LargeLines, ReadOnly: info.Mode().Perm()&0200 == 0}, nil
}
func (s *Service) Save(ctx context.Context, request SaveRequest) (Document, error) {
	path, err := platform.Canonical(request.Path)
	if err != nil {
		return Document{}, err
	}
	hash := sha256.Sum256([]byte(platform.Key(path)))
	lock := &s.locks[int(hash[0])%len(s.locks)]
	lock.Lock()
	defer lock.Unlock()
	if !utf8.ValidString(request.Content) || strings.ContainsRune(request.Content, 0) {
		return Document{}, errs.New("BINARY_FILE", "文档内容必须是 UTF-8 文本。", nil)
	}
	original, err := read(ctx, path)
	creating := err != nil
	mode := os.FileMode(0600)
	if err != nil {
		var notFound bool
		if app, ok := err.(*errs.AppError); ok {
			notFound = app.Code == "NOT_FOUND"
		}
		if !notFound {
			return Document{}, err
		}
		if request.ExpectedVersion != "" {
			return Document{}, errs.New("CONFLICT", "文件已被移走或删除，请另存为以保留编辑。", nil)
		}
		original.Newline = "LF"
	} else {
		if request.ExpectedVersion == "" && !request.Force {
			return Document{}, errs.New("ALREADY_EXISTS", "该文件已存在，请选择其他名称。", map[string]string{"version": original.Version})
		}
		if !request.Force && request.ExpectedVersion != original.Version {
			return Document{}, errs.New("CONFLICT", "文件已在外部修改，请先处理冲突。", map[string]string{"version": original.Version})
		}
		if original.ReadOnly {
			return Document{}, errs.New("PERMISSION_DENIED", "文件为只读，请另存为。", path)
		}
		info, statErr := os.Stat(path)
		if statErr != nil {
			return Document{}, errs.Wrap(statErr, "SAVE_FAILED", "无法读取文件权限。")
		}
		mode = info.Mode().Perm()
	}
	if request.Newline != "" {
		if request.Newline != "LF" && request.Newline != "CRLF" {
			return Document{}, errs.New("INVALID_FORMAT", "不支持的换行格式。", nil)
		}
		original.Newline, original.BOM = request.Newline, request.BOM
	}
	content := strings.ReplaceAll(request.Content, "\r\n", "\n")
	if original.Newline == "CRLF" {
		content = strings.ReplaceAll(content, "\n", "\r\n")
	}
	if original.BOM {
		content = "\ufeff" + content
	}
	if s.BeforeWrite != nil {
		s.BeforeWrite(path, Version([]byte(content)))
	}
	check := func() error {
		current, err := read(ctx, path)
		if creating {
			if app, ok := err.(*errs.AppError); ok && app.Code == "NOT_FOUND" {
				return nil
			}
			if err != nil {
				return err
			}
			return errs.New("CONFLICT", "目标文件已被创建，请重新选择保存位置。", map[string]string{"version": current.Version})
		}
		if err != nil {
			return errs.New("CONFLICT", "保存期间文件状态已变化，请重新读取或另存为。", nil)
		}
		if !request.Force && current.Version != request.ExpectedVersion {
			return errs.New("CONFLICT", "保存期间文件已在外部修改，编辑仍保留。", map[string]string{"version": current.Version})
		}
		if current.ReadOnly {
			return errs.New("PERMISSION_DENIED", "文件为只读，请另存为。", path)
		}
		return nil
	}
	if err = platform.AtomicWriteChecked(ctx, path, []byte(content), mode, check, creating); err != nil {
		return Document{}, errs.Wrap(err, "SAVE_FAILED", "保存失败，编辑仍保留在当前标签中。")
	}
	saved, err := read(ctx, path)
	if err != nil {
		return Document{}, err
	}
	if saved.Version != Version([]byte(content)) {
		return Document{}, errs.New("CONFLICT", "文件在保存完成后再次被修改，请先处理冲突。", map[string]string{"version": saved.Version})
	}
	return saved, nil
}
