package watcher

import (
	"path/filepath"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

func (w *Watcher) trackAsset(asset loadedAsset) error {
	doc, key := platform.Key(asset.doc), platform.Key(asset.path)
	// A late response for a closed tab must not retain its image listeners.
	if _, open := w.files[doc]; !open {
		return nil
	}
	if w.assets[doc][key] != "" {
		return nil
	}
	if len(w.assets[doc]) >= 512 {
		return errs.New("RESOURCE_LIMIT", "文档图片过多，部分图片未监听。", 512)
	}
	parent := nearestDirectory(filepath.Dir(asset.path))
	if parent != "" && w.watched[platform.Key(parent)] == "" {
		if len(w.watched) >= maxWatches {
			return errs.New("RESOURCE_LIMIT", "目录过多，图片监听未启用。", maxWatches)
		}
		if err := w.fs.Add(parent); err != nil {
			return err
		}
		w.watched[platform.Key(parent)] = parent
	}
	if w.assets[doc] == nil {
		w.assets[doc] = map[string]string{}
	}
	w.assets[doc][key] = asset.path
	return nil
}
