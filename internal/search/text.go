package search

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"slices"
	"sort"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/lyone0x/kern/internal/platform"
)

const MaxFileBytes = 5 * 1024 * 1024
const MaxResults = 500

type OpenDocument struct {
	DocumentID string `json:"documentId"`
	Path       string `json:"path"`
	Name       string `json:"name"`
	Content    string `json:"content"`
}
type Options struct {
	RequestID     string         `json:"requestId"`
	OpenDocuments []OpenDocument `json:"openDocuments"`
	Limit         int            `json:"limit"`
}
type Match struct {
	DocumentID string `json:"documentId"`
	Path       string `json:"path"`
	FileName   string `json:"fileName"`
	LineNumber int    `json:"lineNumber"`
	Preview    string `json:"preview"`
}
type Results struct {
	Matches   []Match `json:"matches"`
	Truncated bool    `json:"truncated"`
	Skipped   int     `json:"skipped"`
}
type Searcher struct {
	// Optional UI-only preview. The one-shot CLI/MCP response still contains all matches.
	FirstPage func(requestID string, matches []Match)
	Index     *Index
	mu        sync.Mutex
	cancel    context.CancelFunc
	requestID string
	serial    uint64
}

func (s *Searcher) Cancel(requestID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil && (requestID == "" || s.requestID == requestID) {
		s.cancel()
	}
}
func (s *Searcher) begin(parent context.Context, id string) (context.Context, func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil {
		s.cancel()
	}
	ctx, cancel := context.WithCancel(parent)
	s.cancel = cancel
	s.requestID = id
	s.serial++
	serial := s.serial
	return ctx, func() {
		cancel()
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.serial == serial {
			s.cancel = nil
			s.requestID = ""
		}
	}
}
func (s *Searcher) SearchText(parent context.Context, query string, opts Options) (Results, error) {
	ctx, finish := s.begin(parent, opts.RequestID)
	defer finish()
	result := Results{Matches: []Match{}}
	needle := strings.ToLower(strings.TrimSpace(query))
	if needle == "" {
		return result, nil
	}
	files, _, err := s.Index.snapshot(ctx)
	if err != nil {
		return result, err
	}
	var first func([]Match)
	if s.FirstPage != nil && opts.RequestID != "" {
		first = func(matches []Match) { s.FirstPage(opts.RequestID, matches) }
	}
	return scanFiles(ctx, files, needle, opts, first)
}

// SearchFiles runs the same bounded worker pool on a caller's authorized paths.
func SearchFiles(ctx context.Context, files []File, query string, opts Options) (Results, error) {
	return scanFiles(ctx, files, query, opts, nil)
}

func scanFiles(ctx context.Context, files []File, query string, opts Options, first func([]Match)) (Results, error) {
	result := Results{Matches: []Match{}}
	needle := strings.ToLower(strings.TrimSpace(query))
	if needle == "" {
		return result, nil
	}
	limit := opts.Limit
	if limit <= 0 || limit > MaxResults {
		limit = MaxResults
	}
	type job struct {
		file     File
		document *OpenDocument
	}
	jobs := make([]job, 0, len(files)+len(opts.OpenDocuments))
	overridden := map[string]bool{}
	for _, doc := range opts.OpenDocuments {
		if doc.Path != "" {
			canonical, err := platform.Canonical(doc.Path)
			if err != nil {
				return result, err
			}
			doc.Path = canonical
			key := platform.Key(canonical)
			if overridden[key] {
				continue
			}
			overridden[key] = true
		}
		jobs = append(jobs, job{document: &doc})
	}
	for _, file := range files {
		if !overridden[platform.Key(file.Path)] {
			jobs = append(jobs, job{file: file})
		}
	}
	workCtx, cancelWork := context.WithCancel(ctx)
	defer cancelWork()
	tasks := make(chan job)
	type outcome struct {
		matches []Match
		skipped bool
	}
	found := make(chan outcome, min(runtime.NumCPU(), 8))
	var workers sync.WaitGroup
	worker := func() {
		defer workers.Done()
		defer func() {
			if failure := recover(); failure != nil {
				slog.Error("search worker stopped", "error", failure, "stack", string(debug.Stack()))
				cancelWork()
			}
		}()
		for {
			select {
			case <-workCtx.Done():
				return
			case next, ok := <-tasks:
				if !ok {
					return
				}
				matches, skipped := scanJob(workCtx, next.file, next.document, needle, limit+1)
				select {
				case found <- outcome{matches, skipped}:
				case <-workCtx.Done():
					return
				}
			}
		}
	}
	for n := 0; n < min(runtime.NumCPU(), 8); n++ {
		workers.Add(1)
		go worker()
	}
	go func() {
		defer close(tasks)
		defer func() {
			if failure := recover(); failure != nil {
				slog.Error("search producer stopped", "error", failure, "stack", string(debug.Stack()))
				cancelWork()
			}
		}()
		for _, next := range jobs {
			select {
			case tasks <- next:
			case <-workCtx.Done():
				return
			}
		}
	}()
	go func() { workers.Wait(); close(found) }()
	for outcome := range found {
		if outcome.skipped {
			result.Skipped++
		}
		for _, match := range outcome.matches {
			if len(result.Matches) == limit {
				result.Truncated = true
				cancelWork()
				break
			}
			result.Matches = append(result.Matches, match)
		}
		// Publish at most once, only after the whole contributing file passed its
		// text and authority checks. The final result is still sorted and bounded.
		if first != nil && len(result.Matches) != 0 && ctx.Err() == nil {
			first(slices.Clone(result.Matches[:min(50, len(result.Matches))]))
			first = nil
		}
	}
	if err := ctx.Err(); err != nil {
		return Results{}, err
	}
	if workCtx.Err() != nil && !result.Truncated {
		return Results{}, errors.New("搜索未完成，请重试。")
	}
	sort.Slice(result.Matches, func(a, b int) bool {
		left, right := result.Matches[a], result.Matches[b]
		if left.Path != right.Path {
			return left.Path < right.Path
		}
		if left.DocumentID != right.DocumentID {
			return left.DocumentID < right.DocumentID
		}
		return left.LineNumber < right.LineNumber
	})
	return result, nil
}
func scanJob(ctx context.Context, file File, doc *OpenDocument, needle string, limit int) ([]Match, bool) {
	var reader io.Reader
	var path, name, id string
	if doc != nil {
		if len(doc.Content) > MaxFileBytes {
			return nil, true
		}
		reader = strings.NewReader(doc.Content)
		path, name, id = doc.Path, doc.Name, doc.DocumentID
	} else {
		canonical, err := platform.Canonical(file.Path)
		if err != nil || !platform.Within(canonical, file.RootPath) {
			return nil, true
		}
		resolved, err := platform.Canonical(file.RootPath)
		if err != nil || platform.Key(resolved) != platform.Key(file.RootPath) {
			return nil, true
		}
		root, err := os.OpenRoot(resolved)
		if err != nil {
			return nil, true
		}
		defer root.Close()
		rel, err := filepath.Rel(resolved, canonical)
		if err != nil {
			return nil, true
		}
		stream, err := root.Open(rel)
		if err != nil {
			return nil, true
		}
		defer stream.Close()
		info, err := stream.Stat()
		if err != nil || !info.Mode().IsRegular() || info.Size() > MaxFileBytes {
			return nil, true
		}
		reader = io.LimitReader(stream, MaxFileBytes+1)
		path, name, id = canonical, file.Name, platform.Key(canonical)
	}
	buffered := bufio.NewReaderSize(reader, 8192)
	prefix, _ := buffered.Peek(8192)
	if bytes.ContainsRune(prefix, 0) {
		return nil, true
	}
	scanner := bufio.NewScanner(buffered)
	scanner.Buffer(make([]byte, 64*1024), MaxFileBytes+2)
	matches := []Match{}
	lineNumber, total := 0, 0
	for scanner.Scan() {
		if ctx.Err() != nil {
			return nil, false
		}
		line := scanner.Text()
		total += len(line)
		lineNumber++
		if total > MaxFileBytes || strings.ContainsRune(line, 0) || !utf8.ValidString(line) {
			return nil, true
		}
		at := strings.Index(strings.ToLower(line), needle)
		if at < 0 || len(matches) >= limit {
			continue
		}
		// rune-based clipping preserves CJK characters and keeps the match visible.
		lower := strings.ToLower(line)
		runeAt := utf8.RuneCountInString(lower[:at])
		preview := contextSnippet(line, runeAt)
		matches = append(matches, Match{id, path, name, lineNumber, preview})
	}
	if scanner.Err() != nil {
		return nil, true
	}
	return matches, false
}
func contextSnippet(line string, at int) string {
	runes := []rune(strings.TrimPrefix(line, "\ufeff"))
	if len(runes) <= 160 {
		return strings.TrimSpace(string(runes))
	}
	start := max(0, at-48)
	start = min(start, len(runes)-156)
	end := min(len(runes), start+156)
	snippet := string(runes[start:end])
	if start > 0 {
		snippet = "…" + snippet
	}
	if end < len(runes) {
		snippet += "…"
	}
	return strings.TrimSpace(snippet)
}
