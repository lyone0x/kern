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
	Record   Record `json:"record"`
	Base     string `json:"-"`
	Proposal string `json:"proposal"`
}
type State struct {
	ID         string   `json:"id"`
	Paused     bool     `json:"paused"`
	Activities []Record `json:"activities"`
}
type Session struct {
	id          string
	lane        chan struct{}
	mu          sync.Mutex
	paused      bool
	recent      []Record
	patches     map[string]Patch
	waiting     map[string]chan Human
	History     *History
	Ask         func(Probe)
	Release     func(Probe)
	Changed     func(Record)
	BeforeWrite func(string, string)
}

func NewSession(dir string) *Session {
	return &Session{id: NewID(), History: NewHistory(dir), lane: make(chan struct{}, 1), patches: map[string]Patch{}, waiting: map[string]chan Human{}}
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
func (s *Session) SetPaused(ctx context.Context, v bool) error {
	release, e := s.Lock(ctx)
	if e != nil {
		return e
	}
	defer release()
	s.mu.Lock()
	s.paused = v
	s.mu.Unlock()
	s.signal(Record{})
	return nil
}
func (s *Session) CheckRunning() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.paused {
		return errs.New("AGENT_PAUSED", "Agent 写入已暂停。", nil)
	}
	return nil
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
func (s *Session) Stage(r Record, before, after []byte) (Record, error) {
	s.mu.Lock()
	n := len(before) + len(after)
	for _, p := range s.patches {
		n += len(p.Base) + len(p.Proposal)
	}
	if n > maxBytes || len(s.patches) >= 50 {
		s.mu.Unlock()
		return r, errs.New("STAGING_FULL", "待审阅修改过多，请先处理已有建议。", nil)
	}
	r.ID = NewID()
	r.Time = time.Now().UTC()
	r.Status = "staged"
	s.patches[r.ID] = Patch{r, editorText(before), editorText(after)}
	s.mu.Unlock()
	s.signal(r)
	return r, nil
}
func (s *Session) Patch(id string) (Patch, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.patches[id]
	if !ok {
		return p, errs.New("NOT_FOUND", "该暂存建议已处理或不存在。", nil)
	}
	return p, nil
}
func (s *Session) Finish(id string, accepted bool) error {
	s.mu.Lock()
	p, ok := s.patches[id]
	if !ok {
		s.mu.Unlock()
		return errs.New("NOT_FOUND", "该建议已处理。", nil)
	}
	delete(s.patches, id)
	r := p.Record
	r.Status = "discarded"
	if accepted {
		r.Status = "merged"
	}
	s.remember(r)
	s.mu.Unlock()
	s.signal(r)
	return nil
}
func (s *Session) remember(r Record) {
	s.recent = append(s.recent, r)
	if len(s.recent) > maxRecords {
		s.recent = s.recent[len(s.recent)-maxRecords:]
	}
}
func (s *Session) Applied(r Record) { s.signal(r) }
func (s *Session) State() (State, error) {
	records, e := s.History.List()
	if e != nil {
		return State{}, e
	}
	s.History.MarkAvailable(records)
	s.mu.Lock()
	defer s.mu.Unlock()
	records = append(records, s.recent...)
	for _, p := range s.patches {
		records = append(records, p.Record)
	}
	slices.SortStableFunc(records, func(a, b Record) int { return cmp.Compare(b.Time.UnixNano(), a.Time.UnixNano()) })
	return State{s.id, s.paused, records}, nil
}

func (s *Session) Observe(action, path, section, version string) Record {
	r := Record{ID: NewID(), Time: time.Now().UTC(), Action: action, Path: path, Section: section, After: version, Status: "observed"}
	s.mu.Lock()
	s.remember(r)
	s.mu.Unlock()
	s.signal(r)
	return r
}
