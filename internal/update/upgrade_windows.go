//go:build windows

package update

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
	"golang.org/x/mod/semver"
)

type InstallJob struct {
	Directory    string    `json:"directory"`
	Data         string    `json:"data"`
	Registration string    `json:"registration"`
	Parent       uint32    `json:"parent"`
	Candidate    Candidate `json:"candidate"`
	Package      string    `json:"package"`
	Previous     string    `json:"previous"`
	Language     string    `json:"language"`
	Nonce        string    `json:"nonce"`
	HelperHash   string    `json:"helperHash"`
	DebugPort    int       `json:"debugPort"`
	Phase        string    `json:"phase"`
	ConfirmedPID uint32    `json:"confirmedPID,omitempty"`
	Message      string    `json:"message"`
	work         string
}
type PreparedInstall struct {
	job      InstallJob
	release  func()
	launched bool
}

func validRegistration(key string) bool {
	return key == `Software\Kern\Setup` || strings.HasPrefix(key, `Software\KernInstallerTest\`) && !strings.ContainsAny(strings.TrimPrefix(key, `Software\KernInstallerTest\`), `\/`)
}
func (m *Manager) PrepareInstallation(ctx context.Context, exe, key string, debugPort int) (*PreparedInstall, error) {
	if !validRegistration(key) || installationKind(exe, key) != "installed" {
		return nil, errs.New("UPDATE_INSTALLATION", "请在已安装的 Kern 中更新；便携版请下载 ZIP。", nil)
	}
	file, candidate, e := m.verifiedPackage(ctx)
	if e != nil {
		return nil, e
	}
	if !strings.HasSuffix(candidate.Name, "-setup.exe") {
		return nil, errs.New("UPDATE_INSTALLATION", "此更新包不是安装程序。", nil)
	}
	dir := filepath.Dir(exe)
	release, e := platform.ClaimInstallationUpdate(dir)
	if e != nil {
		return nil, e
	}
	failed := true
	defer func() {
		if failed {
			release()
		}
	}()
	if e = platform.CheckExecutableAvailable(filepath.Join(dir, "kern-cli.exe")); e != nil {
		return nil, e
	}
	previous, e := installedVersion(key)
	if e != nil {
		return nil, e
	}
	if !semver.IsValid(version(previous)) || semver.Compare(version(candidate.Version), version(previous)) <= 0 {
		return nil, errs.New("UPDATE_VERSION", "更新包必须比当前安装版本更新。", nil)
	}
	root, e := installationRoot(dir)
	if e != nil {
		return nil, e
	}
	_, e = readInstalledManifest(root)
	root.Close()
	if e != nil {
		return nil, errs.Wrap(e, "UPDATE_MANIFEST", "无法读取安装文件清单，请手动安装完整新版。")
	}
	job := InstallJob{Directory: dir, Data: m.store.Dir(), Registration: key, Parent: uint32(os.Getpid()), Candidate: candidate, Package: file, Previous: previous, Language: installedLanguage(key), Nonce: rand.Text(), DebugPort: debugPort, Phase: "prepared"}
	helper, e := os.ReadFile(exe)
	if e != nil {
		return nil, e
	}
	job.HelperHash = fmt.Sprintf("sha256:%x", sha256.Sum256(helper))
	work := filepath.Join(m.store.Dir(), "updates", "install-"+job.Nonce)
	if e = os.Mkdir(work, 0700); e != nil {
		return nil, e
	}
	job.work = work
	// Establish the recovery record before writing its helper. No installed
	// bytes can change until this prepared job is durably readable.
	if e = job.save(); e != nil {
		_ = os.Remove(work)
		return nil, e
	}
	if e = platform.AtomicWrite(ctx, filepath.Join(work, "helper.exe"), helper, 0700); e != nil {
		_ = os.Remove(filepath.Join(work, "job.json"))
		_ = os.Remove(work)
		return nil, e
	}
	failed = false
	return &PreparedInstall{job: job, release: release}, nil
}
func (p *PreparedInstall) Cancel() {
	if p.launched {
		_ = os.WriteFile(filepath.Join(p.job.work, "cancel"), nil, 0600)
		p.job.Phase = "cancelled"
		_ = p.job.save()
	}
	if p.release != nil {
		p.release()
		p.release = nil
	}
	if p.launched {
		return
	}
	_ = os.Remove(filepath.Join(p.job.work, "helper.exe"))
	_ = os.Remove(filepath.Join(p.job.work, "job.json"))
	_ = os.Remove(p.job.work)
}
func (p *PreparedInstall) Launch(ctx context.Context) error {
	if e := platform.CheckExecutableAvailable(filepath.Join(p.job.Directory, "kern-cli.exe")); e != nil {
		return e
	}
	command := exec.Command(filepath.Join(p.job.work, "helper.exe"), "--apply-update", filepath.Join(p.job.work, "job.json"))
	command.SysProcAttr = &windowsSysProcAttr
	if e := command.Start(); e != nil {
		return e
	}
	p.launched = true
	done := make(chan error, 1)
	go func() { done <- command.Wait() }()
	timer := time.NewTicker(40 * time.Millisecond)
	defer timer.Stop()
	deadline := time.NewTimer(10 * time.Second)
	defer deadline.Stop()
	for {
		select {
		case e := <-done:
			if e == nil {
				e = errors.New("update helper exited before handshake")
			}
			return e
		case <-ctx.Done():
			_ = os.WriteFile(filepath.Join(p.job.work, "cancel"), nil, 0600)
			return ctx.Err()
		case <-deadline.C:
			_ = os.WriteFile(filepath.Join(p.job.work, "cancel"), nil, 0600)
			return errs.New("UPDATE_TIMEOUT", "更新准备未完成，当前窗口保持打开。", nil)
		case <-timer.C:
			if raw, e := os.ReadFile(filepath.Join(p.job.work, "helper-ready")); e == nil && string(raw) == p.job.Nonce {
				// The helper owns a handle to the same update mutex before this process exits.
				return nil
			}
		}
	}
}
func (j *InstallJob) save() error {
	raw, e := json.Marshal(j)
	if e != nil {
		return e
	}
	return platform.AtomicWrite(context.Background(), filepath.Join(j.work, "job.json"), raw, 0600)
}
func validInstallerCandidate(c Candidate) bool {
	selected, e := SelectRelease(Release{Tag: version(c.Version), URL: c.ReleaseURL, Assets: []Asset{{Name: c.Name, Size: c.Size, Digest: c.Digest, URL: "https://github.com/" + repository + "/releases/download/" + version(c.Version) + "/" + c.Name}}}, "0.0.0", "installed", "amd64")
	return e == nil && selected != nil && filepath.Base(c.Name) == c.Name && c.Name == "Kern-"+c.Version+"-windows-amd64-setup.exe"
}
func loadInstallJob(path string) (*InstallJob, error) {
	raw, e := os.ReadFile(path)
	if e != nil {
		return nil, e
	}
	var j InstallJob
	if len(raw) > 32<<10 || json.Unmarshal(raw, &j) != nil || len(j.Nonce) < 20 || strings.ContainsAny(j.Nonce, `\/.`) || !validRegistration(j.Registration) || !validInstallerCandidate(j.Candidate) || (j.Language != "2052" && j.Language != "1033") {
		return nil, errs.New("UPDATE_JOB", "更新记录无效，未安装。", nil)
	}
	j.work = filepath.Dir(path)
	if platform.Key(j.work) != platform.Key(filepath.Join(j.Data, "updates", "install-"+j.Nonce)) || platform.Key(j.Package) != platform.Key(filepath.Join(j.Data, "updates", j.Candidate.Name)) || !strings.HasSuffix(j.Candidate.Name, "-setup.exe") {
		return nil, errs.New("UPDATE_JOB", "更新文件位置无效。", nil)
	}
	return &j, nil
}

// RunInstallerHelper is an ephemeral mode of the existing GUI executable. It
// runs only a verified complete package and then exits; there is no daemon.
func RunInstallerHelper(jobPath string) error { return runHelper(jobPath, false) }
func RunRecoveryHelper(jobPath string) error  { return runHelper(jobPath, true) }
func runHelper(jobPath string, recoverOnly bool) error {
	j, e := loadInstallJob(jobPath)
	if e != nil {
		return e
	}
	exe, e := os.Executable()
	if e != nil {
		return e
	}
	raw, e := os.ReadFile(exe)
	if e != nil {
		return e
	}
	if platform.Key(exe) != platform.Key(filepath.Join(j.work, "helper.exe")) || fmt.Sprintf("sha256:%x", sha256.Sum256(raw)) != j.HelperHash {
		return errs.New("UPDATE_JOB", "更新协助程序校验失败。", nil)
	}
	release, e := platform.HoldInstallationUpdate(j.Directory)
	if e != nil {
		return e
	}
	defer func() { release() }()
	if e = os.WriteFile(filepath.Join(j.work, "helper-ready"), []byte(j.Nonce), 0600); e != nil {
		return e
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	waitCtx, stopWait := context.WithTimeout(ctx, 30*time.Second)
	waitDone := make(chan error, 1)
	go func() { waitDone <- platform.WaitProcess(waitCtx.Done(), j.Parent) }()
	waitTimer := time.NewTicker(80 * time.Millisecond)
	waiting := true
	for waiting {
		select {
		case e = <-waitDone:
			waiting = false
		case <-waitTimer.C:
			if _, cancelErr := os.Stat(filepath.Join(j.work, "cancel")); cancelErr == nil {
				stopWait()
				<-waitDone
				waitTimer.Stop()
				return nil
			}
		}
	}
	stopWait()
	waitTimer.Stop()
	if e != nil {
		return e
	}
	if _, e = os.Stat(filepath.Join(j.work, "cancel")); e == nil {
		return nil
	}
	if recoverOnly {
		e = errs.New("UPDATE_INTERRUPTED", "上次更新被中断，正在恢复旧版。", nil)
	} else {
		e = j.apply(ctx)
	}
	if e != nil {
		j.Message = "更新未完成，已保留原版本。"
		if j.Phase == "installing" || j.Phase == "verifying" || j.Phase == "restore-failed" {
			if busy := platform.CheckExecutableAvailable(filepath.Join(j.Directory, "kern.exe")); busy != nil {
				j.Message = "新版本尚未确认就绪；请关闭 Kern 后重新打开以恢复，旧版备份已保留。"
				_ = j.save()
				return e
			}
			backup, restoreErr := loadBackup(j.work)
			if restoreErr == nil && platform.Key(backup.Directory) != platform.Key(j.Directory) {
				restoreErr = errors.New("backup directory mismatch")
			}
			if restoreErr == nil {
				restoreErr = backup.Restore(context.Background())
			}
			if restoreErr == nil {
				restoreErr = restoreRegistration(j.work, j.Registration)
			}
			if restoreErr != nil {
				j.Phase = "restore-failed"
				j.Message = "更新恢复未完成，旧版备份已保留，请重新运行本次更新协助程序。"
				_ = j.save()
				return errors.Join(e, restoreErr)
			}
		}
		j.Phase = "failed"
		if app := new(errs.AppError); errors.As(e, &app) {
			j.Message = "更新未完成：" + app.Message + " 原版本已保留。"
		}
		_ = j.save()
	}
	release()
	release = func() {}
	if e != nil {
		_ = j.launch(false)
	}
	return e
}

// Kept at the filesystem boundary so low-space/error results can be exercised
// without filling the user's drive. Production uses the native disk query.
var installationDiskSpace = platform.AvailableDiskBytes

func (j *InstallJob) apply(ctx context.Context) error {
	if installationKind(filepath.Join(j.Directory, "kern.exe"), j.Registration) != "installed" {
		return errs.New("UPDATE_INSTALLATION", "安装位置已改变，未更新。", nil)
	}
	if e := platform.CheckExecutableAvailable(filepath.Join(j.Directory, "kern-cli.exe")); e != nil {
		return e
	}
	locked, e := platform.ReadLocked(j.Package)
	if e != nil {
		return e
	}
	defer locked.Close()
	cache, e := os.OpenRoot(filepath.Dir(j.Package))
	if e != nil {
		return e
	}
	defer cache.Close()
	if e = verifyFile(ctx, cache, j.Candidate.Name, &j.Candidate); e != nil {
		return e
	}
	free, e := installationDiskSpace(j.Directory)
	if e != nil {
		return e
	}
	if free < 512<<20 {
		return errs.New("UPDATE_SPACE", "可用磁盘空间不足，请释放至少512 MB后重试。", nil)
	}
	if e = platform.CheckExecutableAvailable(filepath.Join(j.Directory, "kern.exe")); e != nil {
		return e
	}
	if _, e = BackupInstallation(ctx, j.Directory, j.work); e != nil {
		return e
	}
	if e = snapshotRegistration(j.Directory, j.work, j.Registration); e != nil {
		return e
	}
	j.Phase = "installing"
	if e = j.save(); e != nil {
		return e
	}
	if e = installationCheckpoint(ctx, j, "before-install"); e != nil {
		return e
	}
	command := exec.CommandContext(ctx, j.Package)
	// NSIS parses /D= as the final, unquoted remainder of the command line.
	// exec.Command's normal quoting would wrap that whole argument when the
	// chosen installation directory contains spaces, which NSIS rejects.
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CmdLine: syscall.EscapeArg(j.Package) + " /S /UPDATE /LANGUAGE=" + j.Language + " /D=" + j.Directory}
	if e = command.Run(); e != nil {
		return e
	}
	if e = installationCheckpoint(ctx, j, "after-install"); e != nil {
		return e
	}
	j.Phase = "verifying"
	if e = j.save(); e != nil {
		return e
	}
	got, e := installedVersion(j.Registration)
	if e != nil || got != j.Candidate.Version {
		return errs.New("UPDATE_VERSION", "安装后版本未通过校验。", nil)
	}
	if e = j.launch(true); e != nil {
		return e
	}
	timer := time.NewTicker(100 * time.Millisecond)
	defer timer.Stop()
	limit := time.NewTimer(45 * time.Second)
	defer limit.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-limit.C:
			return errs.New("UPDATE_START", "新版本尚未确认启动，备份保留。", nil)
		case <-timer.C:
			data, e := os.ReadFile(filepath.Join(j.work, "confirmed"))
			if e == nil && string(data) == j.Candidate.Version {
				if confirmed, e := loadInstallJob(filepath.Join(j.work, "job.json")); e == nil {
					j.ConfirmedPID = confirmed.ConfirmedPID
				}
				j.Phase = "completed"
				j.Message = "已更新至 " + j.Candidate.Version
				if e = j.save(); e != nil {
					return e
				}
				return nil
			}
		}
	}
}
func (j *InstallJob) launch(confirm bool) error {
	args := []string{"--data-dir", j.Data}
	if j.DebugPort > 0 {
		args = append(args, "--debug-port", strconv.Itoa(j.DebugPort))
	}
	if confirm {
		args = append(args, "--update-confirm", j.Nonce)
	}
	command := exec.Command(filepath.Join(j.Directory, "kern.exe"), args...)
	command.SysProcAttr = &windowsSysProcAttr
	return command.Start()
}
func ConfirmInstallation(data, nonce, current string) error {
	if nonce == "" {
		return nil
	}
	j, e := loadInstallJob(filepath.Join(data, "updates", "install-"+nonce, "job.json"))
	if e != nil {
		return e
	}
	if j.Phase != "verifying" || j.Candidate.Version != current {
		return errs.New("UPDATE_VERSION", "新版本确认失败。", nil)
	}
	j.ConfirmedPID = uint32(os.Getpid())
	if e = j.save(); e != nil {
		return e
	}
	return platform.AtomicWrite(context.Background(), filepath.Join(j.work, "confirmed"), []byte(current), 0600)
}

// Invocation is internal, before GUI initialization. Files never come from IPC.
func CheckUpdateConfirmation(exe, data, nonce string) error {
	if nonce == "" {
		return platform.CheckInstallationUpdate(exe)
	}
	j, e := loadInstallJob(filepath.Join(data, "updates", "install-"+nonce, "job.json"))
	if e != nil {
		return e
	}
	if j.Phase != "verifying" || platform.Key(exe) != platform.Key(filepath.Join(j.Directory, "kern.exe")) {
		return errs.New("UPDATE_JOB", "无法确认更新启动请求。", nil)
	}
	return nil
}

var windowsSysProcAttr = syscall.SysProcAttr{HideWindow: true}
