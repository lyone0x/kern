// Package assets stores document images and serves only authorized local images.
package assets

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
	"github.com/lyone0x/kern/internal/workspace"
)

const MaxBytes = 20 * 1024 * 1024
const Route = "/__kern_asset__"
const importDirectory = ".assets"

var types = map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".avif": "image/avif"}

type Service struct {
	Roots     func() ([]string, error)
	Read      func(doc, image string)
	mu        sync.RWMutex
	opened    map[string]bool
	writeGate chan struct{}
}

func New(roots func() ([]string, error)) *Service {
	return &Service{Roots: roots, opened: map[string]bool{}, writeGate: make(chan struct{}, 1)}
}
func (s *Service) Opened(path string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.opened[platform.Key(path)] = true
}
func (s *Service) SetOpenPaths(paths []string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.opened = map[string]bool{}
	for _, path := range paths {
		s.opened[platform.Key(path)] = true
	}
}
func (s *Service) document(path string) (string, []string, error) {
	if path == "" {
		return "", nil, errs.New("UNTITLED_DOC", "请先保存文档，再插入图片。", nil)
	}
	canonical, err := platform.Canonical(path)
	if err != nil {
		return "", nil, err
	}
	roots, err := s.Roots()
	if err != nil {
		return "", nil, err
	}
	s.mu.RLock()
	allowed := s.opened[platform.Key(canonical)]
	s.mu.RUnlock()
	for _, root := range roots {
		if platform.Within(canonical, root) {
			allowed = true
			break
		}
	}
	if !allowed || !workspace.MarkdownFile(canonical) {
		return "", nil, errs.New("OUT_OF_WORKSPACE", "该文档不在已授权范围内。", nil)
	}
	info, err := os.Stat(canonical)
	if err != nil {
		return "", nil, errs.Wrap(err, "READ_FAILED", "文档不可用，请先保存文档。")
	}
	if !info.Mode().IsRegular() {
		return "", nil, errs.New("INVALID_PATH", "请选择文档文件。", nil)
	}
	return canonical, roots, nil
}
func validateImage(name string, data []byte) (string, error) {
	extension := strings.ToLower(filepath.Ext(name))
	mime, ok := types[extension]
	if !ok {
		return "", errs.New("INVALID_IMAGE", "不支持此图片格式。", nil)
	}
	if len(data) == 0 || len(data) > MaxBytes {
		return "", errs.New("IMAGE_TOO_LARGE", "图片必须大于 0 字节且不超过 20 MB。", nil)
	}
	detected := http.DetectContentType(data)
	if extension == ".svg" {
		decoder := xml.NewDecoder(bytes.NewReader(data))
		valid := false
		for {
			token, err := decoder.Token()
			if err != nil {
				break
			}
			if element, ok := token.(xml.StartElement); ok {
				valid = element.Name.Local == "svg" && (element.Name.Space == "" || element.Name.Space == "http://www.w3.org/2000/svg")
				break
			}
		}
		if valid {
			detected = mime
		}
	}
	if extension == ".avif" && len(data) >= 16 && string(data[4:8]) == "ftyp" {
		for n := 8; n+4 <= min(len(data), 64); n += 4 {
			if string(data[n:n+4]) == "avif" || string(data[n:n+4]) == "avis" {
				detected = mime
				break
			}
		}
	}
	if detected != mime {
		return "", errs.New("INVALID_IMAGE", "图片内容与扩展名不符。", nil)
	}
	return extension, nil
}
func (s *Service) Save(ctx context.Context, doc, name string, body io.Reader) (relative string, resultErr error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	defer func() { resultErr = errs.Wrap(resultErr, "SAVE_FAILED", "图片保存失败，请重试。") }()
	if err := ctx.Err(); err != nil {
		return "", err
	}
	canonical, _, err := s.document(doc)
	if err != nil {
		return "", err
	}
	data, err := io.ReadAll(io.LimitReader(contextReader{ctx, body}, MaxBytes+1))
	if err != nil {
		return "", errs.Wrap(err, "SAVE_FAILED", "图片读取失败。")
	}
	extension, err := validateImage(name, data)
	if err != nil {
		return "", err
	}
	select {
	case s.writeGate <- struct{}{}:
		defer func() { <-s.writeGate }()
	case <-ctx.Done():
		return "", ctx.Err()
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	root, err := os.OpenRoot(filepath.Dir(canonical))
	if err != nil {
		return "", err
	}
	defer root.Close()
	if err = root.Mkdir(importDirectory, 0755); err != nil && !os.IsExist(err) {
		return "", errs.Wrap(err, "SAVE_FAILED", "无法创建图片目录。")
	}
	// Root refuses symlinks escaping the document directory, including a swapped assets link.
	assets, err := root.OpenRoot(importDirectory)
	if err != nil {
		return "", errs.Wrap(err, "OUT_OF_WORKSPACE", "图片目录不在文档目录内。")
	}
	defer assets.Close()
	for attempt := 0; attempt < 16; attempt++ {
		nonce := make([]byte, 16)
		if _, err = rand.Read(nonce); err != nil {
			return "", err
		}
		filename := time.Now().Format("20060102-150405") + "-" + hex.EncodeToString(nonce[:2]) + extension
		if _, err = assets.Lstat(filename); err == nil {
			continue
		} else if !os.IsNotExist(err) {
			return "", err
		}
		temporary := ".kern.tmp." + hex.EncodeToString(nonce)
		file, err := assets.OpenFile(temporary, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
		if err != nil {
			return "", err
		}
		err = write(ctx, file, data)
		if closeErr := file.Close(); err == nil {
			err = closeErr
		}
		if err == nil {
			err = platform.RetryRename(ctx, func() error { return assets.Rename(temporary, filename) })
		}
		if err != nil {
			_ = assets.Remove(temporary)
			return "", errs.Wrap(err, "SAVE_FAILED", "图片保存失败，请重试。")
		}
		return "./" + importDirectory + "/" + filename, nil
	}
	return "", errs.New("SAVE_FAILED", "图片名称冲突，请重试。", nil)
}

type contextReader struct {
	ctx    context.Context
	reader io.Reader
}

func (r contextReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.reader.Read(p)
}

func write(ctx context.Context, file *os.File, data []byte) error {
	for len(data) > 0 {
		if err := ctx.Err(); err != nil {
			return err
		}
		end := min(len(data), 64*1024)
		n, err := file.Write(data[:end])
		if err != nil {
			return err
		}
		data = data[n:]
	}
	return file.Sync()
}
func (s *Service) open(doc, rel string) (*os.File, error) {
	canonical, roots, err := s.document(doc)
	if err != nil {
		return nil, err
	}
	if rel == "" || strings.ContainsRune(rel, 0) || strings.Contains(rel, ":") || filepath.IsAbs(rel) || strings.HasPrefix(rel, "\\") || strings.HasPrefix(rel, "//") {
		return nil, errs.New("OUT_OF_WORKSPACE", "图片路径不可用。", nil)
	}
	target, err := platform.Canonical(filepath.Join(filepath.Dir(canonical), filepath.FromSlash(rel)))
	if err != nil {
		return nil, err
	}
	if _, ok := types[strings.ToLower(filepath.Ext(target))]; !ok {
		return nil, errs.New("OUT_OF_WORKSPACE", "仅允许读取图片。", nil)
	}
	allowedRoot := ""
	for _, root := range append([]string{filepath.Dir(canonical)}, roots...) {
		if platform.Within(target, root) {
			allowedRoot = root
			break
		}
	}
	if allowedRoot == "" {
		return nil, errs.New("OUT_OF_WORKSPACE", "图片不在已授权目录内。", nil)
	}
	root, err := os.OpenRoot(allowedRoot)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	relative, err := filepath.Rel(allowedRoot, target)
	if err != nil {
		return nil, err
	}
	file, err := root.Open(relative)
	if err != nil {
		return nil, err
	}
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		file.Close()
		if err != nil {
			return nil, err
		}
		return nil, errs.New("INVALID_PATH", "图片路径不是普通文件。", nil)
	}
	if s.Read != nil {
		s.Read(canonical, target)
	}
	return file, nil
}

// Resolve returns a path only after the same authority, type and existence
// checks as the image proxy. Missing or denied references never disclose paths.
func (s *Service) Resolve(ctx context.Context, doc, rel string) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	file, err := s.open(doc, rel)
	if err != nil {
		return "", errs.Wrap(err, "READ_FAILED", "无法访问图片。")
	}
	defer file.Close()
	if err := ctx.Err(); err != nil {
		return "", err
	}
	return file.Name(), nil
}

func (s *Service) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != Route {
			next.ServeHTTP(w, r)
			return
		}
		if r.Method == http.MethodPost {
			if r.Header.Get("X-Kern-Upload") != "image" {
				http.Error(w, "Forbidden", http.StatusForbidden)
				return
			}
			rel, err := s.Save(r.Context(), r.URL.Query().Get("doc"), r.URL.Query().Get("name"), r.Body)
			w.Header().Set("Content-Type", "application/json")
			if err != nil {
				w.WriteHeader(http.StatusBadRequest)
				_, _ = w.Write(errs.Marshal(err))
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]string{"relativePath": rel})
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		file, err := s.open(r.URL.Query().Get("doc"), r.URL.Query().Get("rel"))
		if err != nil {
			code := http.StatusForbidden
			var app *errs.AppError
			if os.IsNotExist(err) || (errors.As(err, &app) && app.Code == "NOT_FOUND") {
				code = http.StatusNotFound
			}
			http.Error(w, http.StatusText(code), code)
			return
		}
		defer file.Close()
		info, err := file.Stat()
		if err != nil {
			http.Error(w, "Not Found", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", types[strings.ToLower(filepath.Ext(file.Name()))])
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'")
		http.ServeContent(w, r, info.Name(), info.ModTime(), file)
	})
}
