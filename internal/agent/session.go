package agent

import (
	"cmp"
	"context"
	"slices"
	"sync"
	"time"

	"github.com/lyone0x/kern/internal/errs"
)

// A fresh answer from the editor, not an asynchronously mirrored dirty bit.
type Human struct {
	Kind    string `json:"kind"`
	Version string `json:"version"`
}
type Probe struct {
	ID   string `json:"id"`
	Path string `json:"path"`
}
type Patch struct {
	Record    Record `json:"record"`
	Base      string `json:"-"`
	Proposal  string `json:"proposal"`
	ref       proposalRef
	loadError error
}
type State struct {
	ID         string   `json:"id"`
	Paused     bool     `json:"paused"`
	Activities []Record `json:"activities"`
	Tasks      []Task   `json:"tasks"`
	Calls      []Record `json:"calls"`
}
type Session struct {
	id          string
	lane        chan struct{}
	mu          sync.Mutex
	publication sync.Mutex
	paused      bool
	updating    bool
	recent      []Record
	patches     map[string]Patch
	waiting     map[string]chan Human
	calls       map[string]*execution
	tasks       []Task
	tasksLoaded bool
	tasksError  error
	History     *History
	Ask         func(Probe)
	Release     func(Probe)
	Changed     func(Record)
	BeforeWrite func(string, string)
}

func NewSession(dir string) *Session {
	return &Session{id: NewID(), History: NewHistory(dir), lane: make(chan struct{}, 1), patches: map[string]Patch{}, waiting: map[string]chan Human{}, calls: map[string]*execution{}}
}

// Both human file mutations and agent commits use this cancellable serialization lane.
func (s *Session) Lock(ctx context.Context) (func(), error) {
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case s.lane <- struct{}{}:
		return func() { <-s.lane }, nil
	}
}
func (s *Session) signal(r Record) {
	if s.Changed != nil {
		s.Changed(r)
	}
}
func (s *Session) Inspect(ctx context.Context, path, version string) (Human, func(), error) {
	p := Probe{NewID(), path}
	ch := make(chan Human, 1)
	s.mu.Lock()
	s.waiting[p.ID] = ch
	s.mu.Unlock()
	done := func() {
		s.mu.Lock()
		delete(s.waiting, p.ID)
		s.mu.Unlock()
		if s.Release != nil {
			s.Release(p)
		}
	}
	if s.Ask != nil {
		s.Ask(p)
	}
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	var h Human
	var e error
	select {
	case <-ctx.Done():
		e = ctx.Err()
	case <-timer.C:
		e = errs.New("DRAFT_STATE_UNAVAILABLE", "编辑器未确认草稿状态；未修改文件。", nil)
	case h = <-ch:
		switch h.Kind {
		case "unopened":
		case "dirty", "active", "background":
			if h.Version != version {
				e = errs.New("CONFLICT", "标签基线与磁盘版本不同，请先处理外部修改。", nil)
			}
		default:
			e = errs.New("DRAFT_STATE_UNAVAILABLE", "编辑器忙或尚未就绪；未修改文件。", nil)
		}
	}
	if e != nil {
		done()
		return Human{}, nil, e
	}
	return h, done, nil
}
func (s *Session) Answer(id string, h Human) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if ch := s.waiting[id]; ch != nil {
		select {
		case ch <- h:
		default:
		}
	}
}
func (s *Session) remember(r Record) {
	s.recent = append(s.recent, r)
	if len(s.recent) > maxRecords {
		s.recent = s.recent[len(s.recent)-maxRecords:]
	}
}
func (s *Session) Applied(r Record) { s.signal(r) }
func (s *Session) State() (State, error) {
	s.mu.Lock()
	e := s.loadTasks()
	s.mu.Unlock()
	if e != nil {
		return State{}, e
	}
	records, e := s.History.List()
	if e != nil {
		return State{}, e
	}
	s.History.MarkAvailable(records)
	s.mu.Lock()
	defer s.mu.Unlock()
	byID := make(map[string]Record, len(records))
	for _, r := range records {
		if _, running := s.calls[r.ID]; !running {
			byID[r.ID] = r
		}
	}
	for _, r := range s.recent {
		byID[r.ID] = r
	}
	for _, p := range s.patches {
		byID[p.Record.ID] = p.Record
	}
	records = make([]Record, 0, len(byID))
	for _, r := range byID {
		records = append(records, r)
	}
	slices.SortStableFunc(records, func(a, b Record) int { return cmp.Compare(b.Time.UnixNano(), a.Time.UnixNano()) })
	calls := make([]Record, 0, len(s.calls))
	for _, c := range s.calls {
		calls = append(calls, c.record)
	}
	return State{ID: s.id, Paused: s.paused, Activities: records, Tasks: slices.Clone(s.tasks), Calls: calls}, nil
}

func (s *Session) Observe(action, path, section, version string) Record {
	return s.ObserveContext(context.Background(), action, path, section, version)
}
