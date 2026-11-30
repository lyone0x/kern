package markdown

import (
	"bytes"
	"encoding/json"
	"github.com/lyone0x/kern/internal/errs"
	"gopkg.in/yaml.v3"
	"maps"
	"reflect"
	"slices"
	"strings"
)

// Offsets enclose only the payload. No complete header => body starts after the BOM.
func metadataBounds(raw []byte, fence string) (start, stop, body int, found bool) {
	text := bytes.TrimPrefix(raw, []byte("\ufeff"))
	bom := len(raw) - len(text)
	line, rest, ok := bytes.Cut(text, []byte{'\n'})
	if !ok || string(bytes.TrimRight(line, "\r\t ")) != fence {
		return 0, 0, bom, false
	}
	start = len(raw) - len(rest)
	for at := start; at < len(raw); {
		line, rest, _ = bytes.Cut(raw[at:], []byte{'\n'})
		next := len(raw) - len(rest)
		if string(bytes.TrimRight(line, "\r\t ")) == fence {
			return start, at, next, true
		}
		at = next
	}
	return 0, 0, bom, false
}
func badMeta(msg string) error { return errs.New("INVALID_FRONTMATTER", msg, nil) }

// UpdateFrontmatter splices only requested top-level key ranges. YAML owns the
// parser and value semantics. Reject a representation if editing it would alter
// another key (e.g. aliases to the edited value), instead of re-emitting the file.
func UpdateFrontmatter(raw []byte, set map[string]json.RawMessage, unset []string) ([]byte, error) {
	start, stop, bom, exists := metadataBounds(raw, "---")
	header := raw[start:stop]
	var doc yaml.Node
	before := map[string]any{}
	if err := yaml.Unmarshal(header, &doc); err != nil {
		return nil, badMeta(err.Error())
	}
	if err := yaml.Unmarshal(header, &before); err != nil {
		return nil, badMeta(err.Error())
	}
	if before == nil {
		before = map[string]any{}
	}
	want := maps.Clone(before)
	remove := map[string]bool{}
	for _, k := range unset {
		if _, ok := set[k]; ok {
			return nil, badMeta("不能同时设置和移除同一个键。")
		}
		remove[k] = true
		delete(want, k)
	}
	encoded := map[string]string{}
	for k, v := range set {
		var compact bytes.Buffer
		if k == "" || json.Compact(&compact, v) != nil {
			return nil, badMeta("元数据需要非空键和 JSON 值。")
		}
		var value any
		if err := yaml.Unmarshal(compact.Bytes(), &value); err != nil {
			return nil, badMeta(err.Error())
		}
		want[k] = value
		encoded[k] = compact.String()
	}
	if reflect.DeepEqual(want, before) {
		return bytes.Clone(raw), nil
	}
	nl := newline(raw)
	var out bytes.Buffer
	pos := 0
	seen := map[string]bool{}
	if len(doc.Content) > 0 {
		m := doc.Content[0]
		if m.Kind != yaml.MappingNode || m.Style&yaml.FlowStyle != 0 {
			return nil, badMeta("仅支持修改块映射元数据；已保留原文件。")
		}
		lines := lineStarts(header)
		for i := 0; i < len(m.Content); i += 2 {
			k, v := m.Content[i], m.Content[i+1]
			key := k.Value
			seen[key] = true
			value, change := encoded[key]
			if !change && !remove[key] {
				continue
			}
			if k.Kind != yaml.ScalarNode || k.Column != 1 || k.Tag != "!!str" {
				return nil, badMeta("无法无损定位元数据键。")
			}
			from := lines[k.Line-1]
			end := len(header)
			if i+2 < len(m.Content) {
				end = lines[m.Content[i+2].Line-1]
			}
			for end > from {
				prior := bytes.LastIndexByte(header[:end-1], '\n') + 1
				last := header[prior:end]
				if len(bytes.TrimSpace(last)) != 0 && last[0] != '#' {
					break
				}
				end = prior
			}
			out.Write(header[pos:from])
			if change {
				quoted, _ := json.Marshal(key)
				out.Write(quoted)
				out.WriteString(": " + value)
				if v.LineComment != "" {
					out.WriteString(" " + v.LineComment)
				}
				out.WriteString(nl)
			}
			pos = end
		}
	}
	out.Write(header[pos:])
	for _, key := range slices.Sorted(maps.Keys(encoded)) {
		if seen[key] {
			continue
		}
		quoted, _ := json.Marshal(key)
		out.Write(quoted)
		out.WriteString(": " + encoded[key] + nl)
	}
	check := map[string]any{}
	if err := yaml.Unmarshal(out.Bytes(), &check); err != nil || !reflect.DeepEqual(want, check) {
		return nil, badMeta("无法在保留其他键的同时完成修改。")
	}
	if exists {
		return splice(raw, start, stop, out.Bytes()), nil
	}
	block := strings.Join([]string{"---", out.String() + "---", ""}, nl)
	return splice(raw, bom, bom, []byte(block)), nil
}
