# Kern 开发与发布

[English](CONTRIBUTING.en.md) | [简体中文](CONTRIBUTING.md)

最终用户安装与 Agent 接入见 [README](README.md) 和 [接入指南](guide/AGENT_SETUP.md)。以下内容用于从源码构建、测试与发布。

## 构建与运行（Windows）

准备 Go 1.26+、Node.js 22.12+ 与 npm。桌面运行需要 Windows WebView2。仓库根目录执行：

```sh
make build
./dist/kern.exe
./dist/kern-cli.exe --version
```

再次运行 `kern.exe "D:\笔记\临时.md"` 会激活已有窗口并追加或复用标签，不改变挂载目录。`kern-cli.exe cli workspace info --json` 则不会唤起窗口：桌面运行时返回 `mode: online`，关闭后返回 `mode: offline`。在线写入遇到人类草稿会暂存建议；接受只合入草稿。编辑器无法确认状态时不写盘，暂停或通信失败均不绕行。

支持 Stdio MCP 的客户端可将 `command` 设为 `kern-cli.exe` 的绝对路径，`args` 设为 `["mcp"]`。无须另起服务；9 个工具与 CLI 共享相同的挂载授权、版本检查和草稿保护。[配置示例与取消语义](guide/AGENT_SETUP.md#安装-mcp)

`make` 默认也是 `build`。首次缺少前端工具时，脚本从 `frontend/package-lock.json` 安装依赖；修改锁文件或切换分支后可先执行 `npm --prefix frontend ci --include=dev`。构建会生成 Wails 绑定、编译并内嵌桌面前端，最后以 `CGO_ENABLED=0` 编译 GUI 和控制台两个入口。没有 GNU Make 时，可使用 Visual Studio 的 `nmake build`，或 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/build.ps1`。

**根 `dist/` 是一次性发布目录。** 每次 `make build` 或 `make dev` 都先删除整个 `dist/`，成功后其中只有 `kern.exe` 和 `kern-cli.exe`；`make clean` 只执行这一步清理。重建前先退出从该目录运行的程序。不要在这里保存笔记或便携 `data/`：需要便携使用时先将 exe 复制到其他目录。`make dev` 生成可传 `--debug-port` 的桌面开发版，默认发布版不启用该端口。

## 目录约定

| 位置 | 用途 |
| --- | --- |
| `cmd/kern/`、`cmd/kern-cli/` | 桌面、控制台入口；共享业务逻辑位于 `internal/` |
| `frontend/src/`、`frontend/bindings/` | 前端源码、生成的 Wails 绑定 |
| `frontend/public/icons/` | 品牌矢量源文件：`kern-full.svg` 完整版、`kern-small.svg` 精简版；前端直接使用，不在根目录维护副本 |
| `frontend/public/licenses/` | 随包分发的字体许可 |
| `skills/kern/` | 面向外部 Agent 的英文技能与中文参考 |
| `guide/` | 面向使用者的接入指南与发行说明 |
| `integrations/` | 用户安装 Skill、生成 MCP 配置的脚本 |
| `scripts/`、`Makefile` | 构建、测试实现与仓库级命令入口 |
| `frontend/dist/` | Vite 中间产物；构建桌面版时由 Go 内嵌，不是发布目录 |
| `dist/` | 构建生成的 Windows 可执行文件，不纳入 Git |
| `docs/`、`docs/adr/`、`docs/archive/` | 维护者本地规范、设计记录、验收与历史原型；不提交、不参与构建或打包 |
| `.scratch/kern-v1/` | 本地 Markdown 工单与隔离验收工作区，不向用户笔记目录写入构建或测试产物 |

## 浏览器预览与检查

```sh
npm --prefix frontend ci --include=dev
npm --prefix frontend run dev
```

打开 <http://127.0.0.1:5173>。浏览器预览使用内存数据，保存不会写入磁盘；只有桌面版才操作真实文件。开发预览可用 `Ctrl+Shift+D` 切换场景，发布版不包含调试菜单。

`npm --prefix frontend run typecheck` 和 `npm --prefix frontend test` 检查前端。完成一次桌面构建后执行 `go test ./...` 检查 Go 模块。单独的 `npm --prefix frontend run build` 生成浏览器版 `frontend/dist/`；生成桌面 exe 请始终使用 `make build`。关闭 Kern 后，`node scripts/test-cli.mjs` 检验发布版离线文件操作，`node scripts/test-ipc.mjs` 会在独立临时目录实际启动发布 GUI、CLI 和第二实例，检验路由、窗口复用与退出释放。

完整入口回归使用 `scripts/build.ps1 -Development` 后运行 `scripts/verify.ps1 -Desktop`，其中 `scripts/test-integration.mjs` 交叉验证属性、图片与 Agent，并检查四种实际窗口尺寸。设置 `KERN_NSIS` 且已有 `release/` 包后，`scripts/verify.ps1 -UpdatePackages` 验证开发宿主的更新检查与下载；`scripts/verify.ps1 -UpdateInstall` 构建当前更新器的两个隔离版本，实测安装重启、草稿/建议保护、CLI/MCP占用、复制失败及中断回退。这不表示已发布的0.2.0具有更新器。桌面验收串行，测试使用独立安装身份、笔记和配置，保留用户真实安装。

## 设计依据

公开范围与限制以 [发行说明](guide/RELEASE_NOTES.md) 为入口，Agent 行为以 [英文技能](skills/kern/SKILL.md) 为入口。维护者的详细需求、设计和验收文档保存在本地 `docs/`，不作为克隆后构建的前置依赖。

## 性能验收

采集口径、样本数、阈值、复测步骤与当前探针边界见 [性能测试规则](guide/BENCHMARKS.zh-CN.md#通过规则)。采集成功、功能通过和性能达标分别判定；tag 工作流不执行硬件性能门槛。

## 本地 Windows 发行包

`make build` 仍只生成 `dist/kern.exe`、`dist/kern-cli.exe`。从 WSL 调用也会执行同一个 Windows PowerShell 构建脚本；完整的安装、升级和卸载测试由发布验收另行执行。安装器使用 NSIS **3.13**；`scripts/install-nsis.ps1 -Destination 路径` 下载并校验固定的便携编译器，把返回的 `makensis.exe` 路径设置为环境变量 `KERN_NSIS` 后运行 `make package`。仅打包机需要 NSIS。

`release/` 包含 `Kern-<version>-windows-amd64-setup.exe`、便携 ZIP 和 CI 内部 SHA-256 清单；公开 Release 只上传安装 EXE 与 ZIP。两个包均包含主程序、CLI、Apache-2.0 许可证和 Agent 接入文件。重新打包会清理旧产物。预发布版本继续只提供 ZIP，避免覆盖正式安装。运行需要 Windows 10/11 x64 与 WebView2，不需要 Go、Node 或 NSIS。

- **便携**：解压到可写目录，运行 `kern.exe`，保留 `portable.flag` 和相邻 `data/`。
- **安装**：运行 `*-setup.exe`，选择简体中文或 English、组件和安装目录。开始菜单始终创建入口，桌面快捷方式默认勾选；完成后可启动 Kern。安装器只负责安装或升级，不显示卸载/修复维护菜单。已有 MSI 安装在确认安装时迁移，保留原路径和数据。
- **卸载**：运行安装目录的 `uninstall.exe`，或在 Windows/Geek 的卸载列表中选择 Kern。图标、版本和卸载路径均登记到系统；按安装文件清单移除程序、快捷方式和注册，保留笔记、应用设置、`data/` 和独立安装的 Agent 技能。正在运行时先关闭应用再操作，不强制结束编辑器。静默部署支持 `/S /LANGUAGE=1033`（英文）或 `/LANGUAGE=2052`（中文），可选 `/D=完整目录` 必须放在最后。
- **门禁**：`node scripts/test-release.mjs` 核对完整包、哈希、图标与版本并启动 GUI/CLI。`powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/test-installer.ps1 -Setup release/Kern-版本-windows-amd64-setup.exe -Interactive` 在隔离安装身份中操作中英文向导、取消、安装、覆盖升级、快捷方式和独立卸载，正式显示名称仍为 Kern；加 `-OldMsi 旧包路径` 验证 MSI 迁移。CI 同样执行，旧 MSI 仅作为迁移夹具构建，不再分发。各桌面测试串行执行并清理自己的窗口。`scripts/test-installer-controls.ps1` 使用真正的 Win32 消息框检查中英文系统按钮和进程隔离；确认按钮按控件 ID 操作，页面翻译仍检查文本，不修改系统显示语言。`powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/test-shortcuts.ps1` 使用 NSIS 生成中文目录快捷方式，在英文与 UTF-8 代码页的独立进程中读取 Unicode 目标、图标及索引，同时验证错误链接被拒绝；需要先构建，并设置 `KERN_NSIS`。快捷方式验收使用 `IShellLinkW`，避免 `WScript.Shell` 的 ANSI 读取把中文替换为 `?`。

## 推送 tag 自动发布

[Windows Release 工作流](.github/workflows/release.yml) 在推送 `v*` tag 时启动，也支持手动运行已有 tag。版本必须为 `v0.1.0` 或 `v0.1.0-rc.1` 这样的 SemVer（当前版本字段范围为 `255.255.65535`，不接受 `+build`）。工作流先将 tag 解析为固定 commit，构建与发布都检出该 commit，统一注入 GUI、CLI/MCP、关于浮层、Windows 版本资源与包名。

1. 将源码、`.github/`、`scripts/`、`skills/`、`guide/`、`integrations/` 和锁文件提交到仓库。`dist/`、`release/`、测试运行数据不提交。
2. 先推送分支，让工作流文件到达远程，再单独推送 tag：

   ```sh
   git push origin main
   git tag v0.1.0
   git push origin v0.1.0
   ```

3. 在 GitHub Actions 查看 `Windows Release`。Windows runner 先执行静态/单元检查、真实 WebView2 桌面与 CLI/MCP 回归，再构建发行版和检验包；任何一步失败均不发布。
4. 成功后自动创建对应 tag 的 Release，只上传 `Kern-<version>-windows-amd64-portable.zip` 与正式版 `Kern-<version>-windows-amd64-setup.exe`。RC 等版本仅上传 ZIP 并标为 prerelease。上传后核对远端文件列表、大小和 SHA-256，再发布 Release；此前保持 draft。草稿从授权后的 Release 列表查找并按 ID 校验；重试时，已有附件完整且哈希一致就直接继续发布，不重复上传。
5. 新 Release 确认公开且文件完整后，自动删除所有更低 SemVer 版本的 Release 及附件，保留 Git tags 和源码历史。发布任务跨版本串行，迟到的低版本任务被拒绝。构建、上传或校验失败不会清理旧版本；若仅清理中途失败，可重跑发布 job，核对已公开包完全一致后继续删除，不覆盖包。非版本 Release 与未发布草稿不在清理范围。GitHub 自带的 Source code ZIP/TAR.GZ 由平台生成，不能作为普通附件删除。

若 tag 已存在但 Actions 没有运行记录，或需要应用工作流、安装验收或发布脚本修复，先将修复提交到默认分支，然后打开 **Actions → Windows Release → Run workflow**，分支选 `main`，`tag` 填要补发的已有版本。手动运行仍以该 tag 构建应用、安装定义及 Changelog；验收工具从提供本次工作流的固定 commit 单独检出到 `.release-verification/`，通过 `-SourceRoot` 指向 tag 源码，不覆盖产品文件。对于带隐藏项功能的版本，使用该目录中的验证入口及修正后的隐藏项测试，其余产品测试、依赖与编译产物继续取 tag；更早版本保留自己的验证入口。搜索测试在同一次页面读取中取得完成状态与结果，避免索引刷新穿插在两次读取之间造成误判；真实空结果、搜索错误与超时仍按原断言处理。原生安装与应用内升级验收也使用同一隔离目录。升级测试通过真实鼠标输入操作，只在明确收到短暂的编辑检查提示、且核对旧进程及未保存草稿仍完好时重试；无响应、校验错误和CLI/MCP占用不会通过重试伪装成功。发布脚本及其依赖同样从该工作流 commit 检出到 `.release-publisher/`，先通过协议回归测试，再读取原 tag 的 Changelog 与该次构建的安装包。无需删除或重打 tag。旧运行的 **Re-run failed jobs** 使用原工作流及旧测试，不能带入这些修复；仅无代码变化的暂时性失败可直接重试。已公开的 Release 只允许核对相同包后续做清理，不能覆盖。tag 推送成功不代表发布成功，应以 Actions 中的运行记录为准。

仅发布 job 获得 `contents: write`，使用仓库自带 `GITHUB_TOKEN`，无需增加个人 token。若组织禁用 Actions 或禁止其创建 Release，需要仓库管理员开放对应权限。安装包未作代码签名。Release 正文来自 [CHANGELOG.md](CHANGELOG.md)：优先提取与 tag 同名的版本段，没有时使用该 tag 快照中的非空 `Unreleased`。工作流在构建前验证条目，并在发布时复用。

本地复现 tag 构建：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/build.ps1 -Version 0.1.0`；随后 `scripts/package.ps1 -Version 0.1.0`。开发回归使用 `scripts/build.ps1 -Development` 和 `scripts/verify.ps1 -Desktop`。原生 DPI/IME 和硬件性能另行验收，自动发布不代表产品性能预算已全部达成。


## 更新 Changelog

要求“更新 changelog”时，默认以最新 commit（HEAD）为基线，覆盖已暂存、未暂存、未跟踪的源文件改动。按 Added、Updated、Fixed、Improved 归入 `Unreleased`；确有需要才加 Removed、Security。保留已有条目、合并重复描述，按用户可感知的结果归纳，不写逐文件流水账。

本地预览下一份 Release 正文：

```sh
node scripts/changelog.mjs v0.1.0
```

准备提交发行版本时，执行 `node scripts/changelog.mjs --finalize v0.1.0`（替换成准备发布的 tag），将未发布条目归入版本段并留下空的 `Unreleased`；已有版本会拒绝覆盖。若直接使用 `Unreleased` 发布，下一次更新前先根据已发布 tag 的快照归档，避免重复记入下一版。工作流不会代为提交文件。

性能方法留在测量指南，范围与使用限制留在发行指南，README 保持长期有效的产品入口。

## 许可证

Kern 使用 [Apache-2.0](LICENSE) 许可证。
