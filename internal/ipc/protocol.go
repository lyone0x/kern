// Package ipc transports one request and one response per local connection. It
// knows nothing about Wails, config directories, authorization roots or notes.
package ipc

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"time"
	"unicode/utf8"

	"github.com/lyone0x/kern/internal/errs"
)

const (
	ConnectTimeout = 150 * time.Millisecond
	CallTimeout    = 15 * time.Second
	requestLimit   = 1 << 20
	responseLimit  = 32 << 20
	toolMethod     = "cli.dispatch"
	openMethod     = "desktop.activate"
)

type request struct {
	ID     string          `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}
type response struct {
	ID    string          `json:"id"`
	OK    *bool           `json:"ok"`
	Data  json.RawMessage `json:"data,omitempty"`
	Error *errs.AppError  `json:"error,omitempty"`
}
type toolParams struct {
	Args []string `json:"args"`
}
type openParams struct {
	Paths []string `json:"paths"`
}

func protocolError() error {
	return errs.New("IPC_PROTOCOL", "桌面通信格式不匹配；未转为离线执行。", nil)
}
func tooLarge() error {
	return errs.New("IPC_FRAME_TOO_LARGE", "桌面通信内容过大，请缩小请求或按章节读取。", nil)
}
func transportError(err error) error {
	var app *errs.AppError
	var timeout net.Error
	switch {
	case errors.As(err, &app):
		return app
	case errors.Is(err, context.DeadlineExceeded), errors.As(err, &timeout) && timeout.Timeout():
		return errs.New("IPC_TIMEOUT", "桌面通信超时；未转为离线执行。", nil)
	case errors.Is(err, os.ErrPermission):
		return errs.New("PERMISSION_DENIED", "无法访问当前用户的桌面管道。", nil)
	case errors.Is(err, context.Canceled):
		return errs.New("CANCELLED", "桌面调用已取消。", nil)
	default:
		return errs.New("IPC_UNAVAILABLE", "桌面连接中断；请核对状态，未转为离线执行。", nil)
	}
}

func readFrame(r io.Reader, limit int, v any) error {
	line, err := bufio.NewReader(io.LimitReader(r, int64(limit)+1)).ReadBytes('\n')
	if len(line) > limit {
		return tooLarge()
	}
	if err != nil {
		if errors.Is(err, io.EOF) && len(line) > 0 {
			return protocolError()
		}
		return err
	}
	if !utf8.Valid(line) {
		return protocolError()
	}
	if err := json.Unmarshal(line, v); err != nil {
		return protocolError()
	}
	return nil
}
func writeFrame(w io.Writer, v any, limit int) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	if len(b)+1 > limit {
		return tooLarge()
	}
	b = append(b, '\n')
	n, err := w.Write(b)
	if n != len(b) && err == nil {
		return io.ErrShortWrite
	}
	return err
}
func decodeParams(data json.RawMessage, dst any) error {
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if len(data) == 0 || data[0] != '{' || d.Decode(dst) != nil {
		return protocolError()
	}
	return nil
}

// Handler separates human activation from agent commands. In particular, tool
// parameters never select a data directory, an online policy or a GUI action.
type Dispatch func(context.Context, []string) (any, error)
type Handler struct {
	Dispatch Dispatch
	Activate func([]string) error
}

func (h Handler) handle(ctx context.Context, q request) (any, error) {
	if q.ID == "" || len(q.ID) > 128 {
		return nil, protocolError()
	}
	switch q.Method {
	case toolMethod:
		var p toolParams
		if decodeParams(q.Params, &p) != nil || len(p.Args) == 0 || h.Dispatch == nil {
			return nil, protocolError()
		}
		return h.Dispatch(ctx, p.Args)
	case openMethod:
		var p openParams
		if decodeParams(q.Params, &p) != nil || len(p.Paths) > 128 || h.Activate == nil {
			return nil, protocolError()
		}
		if err := h.Activate(p.Paths); err != nil {
			return nil, err
		}
		return true, nil
	default:
		return nil, errs.New("IPC_METHOD_NOT_FOUND", "桌面不支持该通信方法。", nil)
	}
}
