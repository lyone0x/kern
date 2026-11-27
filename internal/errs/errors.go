// Package errs defines recoverable errors shared by desktop and command-line interfaces.
package errs

import (
	"encoding/json"
	"errors"
	"os"
)

type AppError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Detail  any    `json:"detail,omitempty"`
}

func (e *AppError) Error() string                    { return e.Message }
func New(code, message string, detail any) *AppError { return &AppError{code, message, detail} }
func Wrap(err error, fallback, message string) error {
	if err == nil {
		return nil
	}
	var app *AppError
	if errors.As(err, &app) {
		return app
	}
	code := fallback
	if errors.Is(err, os.ErrNotExist) {
		code = "NOT_FOUND"
	}
	if errors.Is(err, os.ErrPermission) {
		code = "PERMISSION_DENIED"
	}
	return New(code, message, err.Error())
}
func Marshal(err error) []byte {
	var app *AppError
	if !errors.As(err, &app) {
		app = New("INTERNAL_ERROR", "操作未完成，请重试。", err.Error())
	}
	data, _ := json.Marshal(app)
	return data
}
