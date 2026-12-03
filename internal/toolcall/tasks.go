package toolcall

import (
	"context"
	"strings"

	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/errs"
)

// Remove only the common task option; the command's standard flag parser still
// validates every remaining argument. Skip values even when they look like flags.
func taskArgument(args []string) (string, []string, error) {
	out := make([]string, 0, len(args))
	id, seen := "", false
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--" {
			out = append(out, args[i:]...)
			break
		}
		if !strings.HasPrefix(arg, "-") {
			out = append(out, args[i:]...)
			break
		}
		key, value, inline := strings.Cut(strings.TrimLeft(arg, "-"), "=")
		if key == "task-id" {
			if !inline {
				i++
				if i >= len(args) {
					return "", nil, errs.New("INVALID_ARGUMENT", "任务ID缺失。", nil)
				}
				value = args[i]
			}
			if seen || value == "" {
				return "", nil, errs.New("INVALID_ARGUMENT", "任务ID只能提供一次且不能为空。", nil)
			}
			id, seen = value, true
			continue
		}
		out = append(out, arg)
		if !inline && key != "json" && key != "overwrite" && i+1 < len(args) {
			i++
			out = append(out, args[i])
		}
	}
	return id, out, nil
}
func taskCommand(ctx context.Context, s *agent.Session, name string, args []string) (any, error) {
	f := flags(name)
	id := f.String("task-id", "", "Task ID")
	title := f.String("name", "", "Task name")
	if e := parse(f, args); e != nil {
		return nil, e
	}
	switch name {
	case "task create":
		if *id != "" {
			return nil, errs.New("INVALID_ARGUMENT", "新任务ID由Kern生成。", nil)
		}
		return s.CreateTask(ctx, *title)
	case "task rename":
		return s.RenameTask(ctx, *id, *title)
	case "task end":
		if *title != "" {
			return nil, errs.New("INVALID_ARGUMENT", "结束任务不接受名称参数。", nil)
		}
		return s.EndTask(ctx, *id)
	case "task list":
		if *id != "" || *title != "" {
			return nil, errs.New("INVALID_ARGUMENT", "列出任务不接受ID或名称。", nil)
		}
		return s.Tasks()
	default:
		return nil, errs.New("UNSUPPORTED_COMMAND", "不支持此任务命令。", name)
	}
}
