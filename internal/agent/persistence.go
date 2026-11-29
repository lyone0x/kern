package agent

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

// One small atomic manifest commits tasks, pauses and proposal ownership. Large
// proposal bodies are immutable; their checksum and byte budget live here.
// Old tasks.json is read on first upgrade, never used to mask a broken manifest.
type proposalRef struct {
	Record Record `json:"record"`
	Hash   string `json:"hash"`
	Bytes  int64  `json:"bytes"`
}
type persistedSession struct {
	Format    int           `json:"format"`
	Paused    bool          `json:"paused"`
	Tasks     []Task        `json:"tasks"`
	Proposals []proposalRef `json:"proposals"`
}
type proposalBody struct {
	Before []byte `json:"before"`
	After  []byte `json:"after"`
}

func readBounded(path string, limit int64) ([]byte, error) {
	f, e := os.Open(path)
	if e != nil {
		return nil, e
	}
	defer f.Close()
	info, e := f.Stat()
	if e != nil {
		return nil, e
	}
	if !info.Mode().IsRegular() || info.Size() > limit {
		return nil, errors.New("state file exceeds bound or is not regular")
	}
	raw, e := io.ReadAll(io.LimitReader(f, limit+1))
	if e == nil && int64(len(raw)) > limit {
		e = errors.New("state file exceeds bound")
	}
	return raw, e
}
func stateFailure(e error) error {
	return errs.Wrap(e, "TASK_STATE_FAILED", "任务恢复数据不可读或已损坏；原文件已保留，请修复后重试。")
}
func (s *Session) loadTasks() error {
	if s.tasksLoaded {
		return s.tasksError
	}
	s.tasksLoaded = true
	state := persistedSession{Format: 1, Tasks: []Task{}, Proposals: []proposalRef{}}
	raw, e := readBounded(filepath.Join(s.History.dir, "session.json"), 1<<20)
	if os.IsNotExist(e) {
		if _, markerErr := os.Stat(filepath.Join(s.History.dir, "recovery.version")); markerErr == nil || !os.IsNotExist(markerErr) {
			s.tasksError = stateFailure(errors.New("recovery manifest is missing"))
			return s.tasksError
		}
		raw, e = readBounded(filepath.Join(s.History.dir, "tasks.json"), 1<<20)
		if os.IsNotExist(e) {
			e = nil
		} else if e == nil {
			e = json.Unmarshal(raw, &state.Tasks)
		}
	} else if e == nil {
		var required map[string]json.RawMessage
		e = json.Unmarshal(raw, &required)
		if e == nil {
			for _, key := range []string{"format", "paused", "tasks", "proposals"} {
				if value, ok := required[key]; !ok || string(value) == "null" {
					e = errors.New("incomplete recovery manifest")
					break
				}
			}
		}
		if e == nil {
			e = json.Unmarshal(raw, &state)
		}
	}
	if e == nil && (state.Format != 1 || state.Tasks == nil || len(state.Tasks) > 200 || len(state.Proposals) > 50) {
		e = errors.New("invalid recovery manifest")
	}
	seen := map[string]bool{}
	if e == nil {
		for i := range state.Tasks {
			task := &state.Tasks[i]
			_, nameErr := taskName(task.Name)
			if !validTaskID(task.ID) || seen[task.ID] || nameErr != nil || (task.Status != "waiting" && task.Status != "completed" && task.Status != "interrupted") {
				e = errors.New("invalid task record")
				break
			}
			seen[task.ID] = true
			if task.Status == "waiting" {
				task.Status = "interrupted"
			}
		}
	}
	proposals := map[string]Patch{}
	var total int64
	if e == nil {
		for _, ref := range state.Proposals {
			r := ref.Record
			if !validTaskID(r.ID) || ref.Hash == "" || ref.Bytes < 0 || proposals[r.ID].Record.ID != "" || (r.Status != "staged" && r.Status != "merged" && r.Status != "discarded") || (r.TaskID != "" && !seen[r.TaskID]) {
				e = errors.New("invalid proposal reference")
				break
			}
			total += ref.Bytes
			if total > maxBytes {
				e = errors.New("proposal budget exceeded")
				break
			}
			p := Patch{Record: r, ref: ref}
			if r.Status != "discarded" {
				body, err := readBounded(s.proposalPath(r.ID), maxBytes*2)
				var data proposalBody
				if err == nil && fmt.Sprintf("sha256:%x", sha256.Sum256(body)) != ref.Hash {
					err = errors.New("proposal checksum differs")
				}
				if err == nil {
					err = json.Unmarshal(body, &data)
				}
				if err == nil && (int64(len(data.Before)+len(data.After)) != ref.Bytes || document.Version(data.Before) != r.Before || document.Version(data.After) != r.After || !utf8.Valid(data.Before) || !utf8.Valid(data.After)) {
					err = errors.New("proposal baseline differs")
				}
				if err != nil {
					p.loadError = errs.Wrap(err, "STAGING_CORRUPT", "建议或基线不可读，原记录已保留；请恢复数据后重试，或明确保留当前文档。")
					p.Record.RecoveryError = "建议或基线不可读，未用空内容替代。"
				} else {
					p.Base = editorText(data.Before)
					p.Proposal = editorText(data.After)
				}
				// Accepting is not a disk save. An unacknowledged draft must be reviewed again.
				if r.Status == "merged" {
					p.Record.Status = "staged"
					p.Record.Recovered = true
				}
			}
			proposals[r.ID] = p
		}
	}
	if e != nil {
		s.tasksError = stateFailure(e)
		return s.tasksError
	}
	s.tasks, s.paused, s.patches = state.Tasks, state.Paused, proposals
	s.protectHistory()
	// Complete a durable discard whose final audit/cleanup was interrupted. This
	// acknowledges a user decision only; it never replays a note mutation.
	for id, p := range s.patches {
		if p.Record.Status == "discarded" {
			if err := s.History.Append(context.Background(), p.Record); err != nil {
				s.tasksError = stateFailure(err)
				return s.tasksError
			}
			remaining := maps.Clone(s.patches)
			delete(remaining, id)
			if err := s.saveState(context.Background(), s.tasks, s.paused, remaining); err != nil {
				s.tasksError = err
				return err
			}
		}
	}
	// Only a validated manifest can authorize removing uncommitted payloads.
	if e := s.cleanProposalOrphans(); e != nil {
		s.tasksError = stateFailure(e)
		return s.tasksError
	}
	return nil
}
func (s *Session) proposalPath(id string) string {
	return filepath.Join(s.History.dir, "proposals", id+".json")
}
func (s *Session) saveState(ctx context.Context, tasks []Task, paused bool, patches map[string]Patch) error {
	state := persistedSession{Format: 1, Paused: paused, Tasks: tasks, Proposals: make([]proposalRef, 0, len(patches))}
	for _, p := range patches {
		ref := p.ref
		ref.Record = p.Record
		ref.Record.CanRollback = false
		ref.Record.RecoveryError = ""
		state.Proposals = append(state.Proposals, ref)
	}
	slices.SortFunc(state.Proposals, func(a, b proposalRef) int { return strings.Compare(a.Record.ID, b.Record.ID) })
	raw, e := json.Marshal(state)
	if e != nil {
		return e
	}
	if len(raw) > 1<<20 {
		return errs.New("TASKS_FULL", "任务恢复记录已满，请先处理建议或归档任务。", nil)
	}
	if e = os.MkdirAll(s.History.dir, 0700); e != nil {
		return stateFailure(e)
	}
	marker := filepath.Join(s.History.dir, "recovery.version")
	if _, err := os.Stat(marker); os.IsNotExist(err) {
		if e = platform.AtomicWrite(ctx, marker, []byte("1\n"), 0600); e != nil {
			return stateFailure(e)
		}
	} else if err != nil {
		return stateFailure(err)
	}
	if e = platform.AtomicWrite(ctx, filepath.Join(s.History.dir, "session.json"), raw, 0600); e != nil {
		return stateFailure(e)
	}
	s.tasks, s.paused, s.patches = tasks, paused, patches
	s.protectHistory()
	return nil
}
func (s *Session) saveTasks(ctx context.Context, tasks []Task) error {
	kept := s.retainedTasks(tasks)
	removed := map[string]bool{}
	for _, old := range s.tasks {
		if !slices.ContainsFunc(kept, func(t Task) bool { return t.ID == old.ID }) {
			removed[old.ID] = true
		}
	}
	if e := s.saveState(ctx, kept, s.paused, s.patches); e != nil {
		return e
	}
	return s.History.removeTaskRecords(ctx, removed)
}
