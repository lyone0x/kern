package agent

import (
	"bytes"
	"fmt"
	"github.com/lyone0x/kern/internal/document"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func TestHistoryReadDoesNotWaitForEditorProbe(t *testing.T) {
	h := NewHistory(t.TempDir())
	reached, release, finished := make(chan struct{}), make(chan struct{}), make(chan error, 1)
	go func() {
		_, err := h.Apply(t.Context(), Record{}, nil, func() error { close(reached); <-release; return nil })
		finished <- err
	}()
	<-reached
	read := make(chan error, 1)
	go func() {
		rows, err := h.List()
		if err == nil && (len(rows) != 1 || rows[0].Status != "prepared") {
			err = fmt.Errorf("expected pending intent, got %+v", rows)
		}
		read <- err
	}()
	select {
	case err := <-read:
		if err != nil {
			t.Error(err)
		}
	case <-time.After(300 * time.Millisecond):
		t.Error("status read waited for editor probe")
	}
	close(release)
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
}

func TestHistoryCanBeObservedDuringConcurrentCalls(t *testing.T) {
	h := NewHistory(t.TempDir())
	if err := h.Append(t.Context(), Record{ID: NewID(), Status: "observed"}); err != nil {
		t.Fatal(err)
	}
	stop := make(chan struct{})
	failures := make(chan error, 4)
	var readers sync.WaitGroup
	for range 4 {
		readers.Go(func() {
			for {
				select {
				case <-stop:
					return
				default:
				}
				if _, err := h.List(); err != nil {
					failures <- err
					return
				}
			}
		})
	}
	for range 80 {
		if err := h.Append(t.Context(), Record{ID: NewID(), Status: "observed"}); err != nil {
			t.Error(err)
			break
		}
	}
	close(stop)
	readers.Wait()
	close(failures)
	for err := range failures {
		t.Error(err)
	}
}

func TestSnapshotLRUAndLogRotation(t *testing.T) {
	h := NewHistory(t.TempDir())
	first := []byte("important")
	var ids []string
	for i := 0; i < maxSnapshots; i++ {
		r, e := h.Apply(t.Context(), Record{Before: document.Version(first)}, first, func() error { return nil })
		if e != nil {
			t.Fatal(e)
		}
		ids = append(ids, r.ID)
	}
	_, b, e := h.Snapshot(ids[0])
	if e != nil || !bytes.Equal(b, first) {
		t.Fatal(e)
	}
	if _, e = h.Apply(t.Context(), Record{Before: document.Version(first)}, first, func() error { return nil }); e != nil {
		t.Fatal(e)
	}
	if _, _, e = h.Snapshot(ids[0]); e != nil {
		t.Fatal("recently used snapshot evicted", e)
	}
	if _, _, e = h.Snapshot(ids[1]); e == nil {
		t.Fatal("LRU entry retained")
	}
	entries, e := h.List()
	if e != nil {
		t.Fatal(e)
	}
	for i := 0; i < maxRecords+1; i++ {
		entries = append(entries, Record{ID: NewID(), Action: fmt.Sprint(i)})
	}
	if e = h.store(t.Context(), entries); e != nil {
		t.Fatal(e)
	}
	entries, e = h.List()
	if e != nil || len(entries) != maxRecords || entries[0].Action != "1" {
		t.Fatal(len(entries), e)
	}
}
func TestSnapshotCapacityAndCorruption(t *testing.T) {
	h := NewHistory(t.TempDir())
	dir := filepath.Join(h.dir, "snapshots")
	if e := os.MkdirAll(dir, 0700); e != nil {
		t.Fatal(e)
	}
	var records []Record
	for i := 0; i < 3; i++ {
		id := NewID()
		p := filepath.Join(dir, id+".bin")
		f, e := os.Create(p)
		if e != nil {
			t.Fatal(e)
		}
		e = f.Truncate(20 << 20)
		f.Close()
		if e != nil {
			t.Fatal(e)
		}
		ts := time.Unix(int64(i+10), 0)
		os.Chtimes(p, ts, ts)
		records = append(records, Record{ID: id, Before: "bad", Status: "applied"})
	}
	if e := h.prune(dir, records); e != nil {
		t.Fatal(e)
	}
	list, _ := os.ReadDir(dir)
	if len(list) != 2 {
		t.Fatal(len(list))
	}
	if e := h.store(t.Context(), records); e != nil {
		t.Fatal(e)
	}
	if _, _, e := h.Snapshot(records[2].ID); e == nil {
		t.Fatal("corrupt snapshot accepted")
	}
}
