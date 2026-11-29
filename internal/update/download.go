package update

import (
	"archive/zip"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"debug/pe"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

func readResponse(r io.Reader, limit int64) ([]byte, error) {
	data, e := io.ReadAll(io.LimitReader(r, limit+1))
	if e != nil {
		return nil, e
	}
	if int64(len(data)) > limit {
		return nil, errs.New("UPDATE_RESPONSE", "更新响应超过大小限制。", nil)
	}
	return data, nil
}
func (m *Manager) cache() (*os.Root, string, error) {
	dir := filepath.Join(m.store.Dir(), "updates")
	if e := os.MkdirAll(dir, 0700); e != nil {
		return nil, "", e
	}
	actual, e := platform.Canonical(dir)
	if e != nil {
		return nil, "", e
	}
	if platform.Key(actual) != platform.Key(dir) {
		return nil, "", errs.New("UPDATE_CACHE", "更新缓存目录不能指向其他位置。", nil)
	}
	root, e := os.OpenRoot(dir)
	return root, dir, e
}

type progressWriter struct {
	manager *Manager
	ctx     context.Context
	last    time.Time
	count   int64
}

func (p *progressWriter) Write(b []byte) (int, error) {
	if e := p.ctx.Err(); e != nil {
		return 0, e
	}
	p.count += int64(len(b))
	if time.Since(p.last) > 100*time.Millisecond {
		p.last = time.Now()
		p.manager.mu.Lock()
		p.manager.state.Received = p.count
		p.manager.state.Revision++
		state := p.manager.state
		p.manager.mu.Unlock()
		p.manager.emit(state)
	}
	return len(b), nil
}
func (m *Manager) Download(ctx context.Context) State {
	ctx, ok := m.begin(ctx, "downloading")
	if !ok {
		return m.State()
	}
	m.mu.Lock()
	candidate := m.state.Candidate
	m.mu.Unlock()
	m.emit(m.State())
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	file, n, e := m.download(ctx, candidate)
	if e != nil {
		return m.complete("error", e)
	}
	m.mu.Lock()
	m.file = file
	m.state.Received = n
	m.mu.Unlock()
	return m.complete("ready", nil)
}
func (m *Manager) download(ctx context.Context, candidate *Candidate) (string, int64, error) {
	root, dir, e := m.cache()
	if e != nil {
		return "", 0, e
	}
	defer root.Close()
	var id [8]byte
	rand.Read(id[:])
	part := fmt.Sprintf("%x.part", id)
	f, e := root.OpenFile(part, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return "", 0, e
	}
	defer root.Remove(part)
	defer f.Close()
	req, e := http.NewRequestWithContext(ctx, "GET", candidate.URL, nil)
	if e != nil {
		return "", 0, e
	}
	req.Header.Set("User-Agent", "Kern/"+m.options.Current)
	req.Header.Set("Accept-Encoding", "identity")
	response, e := m.client.Do(req)
	if e != nil {
		return "", 0, e
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		return "", 0, errs.New("UPDATE_DOWNLOAD", "更新包下载失败，请重试。", response.StatusCode)
	}
	if response.ContentLength >= 0 && response.ContentLength != candidate.Size {
		return "", 0, errs.New("UPDATE_VERIFY", "更新包大小与发行记录不一致。", nil)
	}
	hash := sha256.New()
	progress := &progressWriter{manager: m, ctx: ctx}
	n, e := io.Copy(io.MultiWriter(f, hash, progress), io.LimitReader(response.Body, candidate.Size+1))
	if e != nil {
		return "", 0, e
	}
	if e = ctx.Err(); e != nil {
		return "", 0, e
	}
	if n != candidate.Size || fmt.Sprintf("sha256:%x", hash.Sum(nil)) != candidate.Digest {
		return "", 0, errs.New("UPDATE_VERIFY", "更新包不完整或 SHA-256 校验失败，已移除下载文件。", nil)
	}
	if e = f.Sync(); e != nil {
		return "", 0, e
	}
	if e = f.Close(); e != nil {
		return "", 0, e
	}
	if e = verifyFile(ctx, root, part, candidate); e != nil {
		return "", 0, e
	}
	if e = ctx.Err(); e != nil {
		return "", 0, e
	}
	if e = root.Rename(part, candidate.Name); e != nil {
		return "", 0, e
	}
	return filepath.Join(dir, candidate.Name), n, nil
}
func verifyFile(ctx context.Context, root *os.Root, name string, candidate *Candidate) error {
	f, e := root.Open(name)
	if e != nil {
		return e
	}
	defer f.Close()
	info, e := f.Stat()
	if e != nil {
		return e
	}
	if !info.Mode().IsRegular() || info.Size() != candidate.Size {
		return errs.New("UPDATE_VERIFY", "已下载文件大小发生变化，请重新下载。", nil)
	}
	if strings.HasSuffix(candidate.Name, ".zip") {
		archive, err := zip.NewReader(f, info.Size())
		if err != nil {
			return errs.New("UPDATE_VERIFY", "更新包不是完整的 ZIP 文件。", nil)
		}
		required := map[string]bool{"kern.exe": false, "kern-cli.exe": false, "portable.flag": false}
		for _, entry := range archive.File {
			if _, ok := required[entry.Name]; ok && !entry.FileInfo().IsDir() {
				required[entry.Name] = true
			}
		}
		for _, exists := range required {
			if !exists {
				return errs.New("UPDATE_VERIFY", "便携包缺少必要的程序文件。", nil)
			}
		}
	} else {
		executable, err := pe.NewFile(f)
		if err != nil {
			return errs.New("UPDATE_VERIFY", "更新包不是有效的 Windows 安装程序。", nil)
		}
		defer executable.Close()
		if executable.Characteristics&pe.IMAGE_FILE_EXECUTABLE_IMAGE == 0 || executable.Characteristics&pe.IMAGE_FILE_DLL != 0 || executable.OptionalHeader == nil {
			return errs.New("UPDATE_VERIFY", "更新包文件类型不匹配。", nil)
		}
	}
	if _, e = f.Seek(0, io.SeekStart); e != nil {
		return e
	}
	hash := sha256.New()
	buffer := make([]byte, 128<<10)
	for {
		if e = ctx.Err(); e != nil {
			return e
		}
		n, readErr := f.Read(buffer)
		if n > 0 {
			hash.Write(buffer[:n])
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return readErr
		}
	}
	if fmt.Sprintf("sha256:%x", hash.Sum(nil)) != candidate.Digest {
		return errs.New("UPDATE_VERIFY", "已下载文件校验失败，请重新下载。", nil)
	}
	return nil
}
func (m *Manager) VerifiedPath(ctx context.Context) (string, error) {
	file, _, e := m.verifiedPackage(ctx)
	return file, e
}

// Return the candidate paired with the bytes that were checked. A concurrent
// manual check must not substitute newer metadata into an already verified job.
func (m *Manager) verifiedPackage(ctx context.Context) (string, Candidate, error) {
	m.mu.Lock()
	candidate, file, status, revision := m.state.Candidate, m.file, m.state.Status, m.state.Revision
	m.mu.Unlock()
	if candidate == nil || status != "ready" || file == "" {
		return "", Candidate{}, errs.New("UPDATE_NOT_READY", "请先下载并校验更新包。", nil)
	}
	root, dir, e := m.cache()
	if e != nil {
		return "", Candidate{}, e
	}
	defer root.Close()
	if e = verifyFile(ctx, root, candidate.Name, candidate); e != nil {
		m.mu.Lock()
		if m.state.Revision == revision {
			m.file = ""
			m.state.Status = "error"
			m.state.Revision++
			m.state.Code = "UPDATE_VERIFY"
			m.state.Message = "已下载文件发生变化，请重新下载。"
		}
		state := m.state
		m.mu.Unlock()
		m.emit(state)
		return "", Candidate{}, e
	}
	return filepath.Join(dir, candidate.Name), *candidate, nil
}
