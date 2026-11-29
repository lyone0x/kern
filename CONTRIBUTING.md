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
- **打 tag 前的本地 L3 验收**：在真实 Windows 桌面运行上面的 `scripts/verify.ps1 -Desktop`，以及安装和升级回退检查；已验证且源码、依赖和构建条件不变的结果可复用。`node scripts/test-release.mjs` 验证便携包启动；`scripts/test-installer.ps1 -Setup <安装包路径> -Interactive` 验证双语安装、快捷方式与卸载，附 `-OldMsi <路径>` 可验证旧 MSI 迁移。应用内升级和故障回退由 `scripts/test-update-install.ps1` 验证。这些脚本保留在仓库中，不在 tag 流水线中运行。

## 推送 tag 自动发布

[Windows Release 工作流](.github/workflows/release.yml) 在推送 `v*` tag 时启动，也支持手动运行已有 tag。版本必须为 `v0.1.0` 或 `v0.1.0-rc.1` 这样的 SemVer（当前版本字段范围为 `255.255.65535`，不接受 `+build`）。工作流先将 tag 解析为固定 commit，构建与发布都检出该 commit，统一注入 GUI、CLI/MCP、关于浮层、Windows 版本资源与包名。

1. 将源码、`.github/`、`scripts/`、`skills/`、`guide/`、`integrations/` 和锁文件提交到仓库。`dist/`、`release/`、测试运行数据不提交。
2. 先推送分支，让工作流文件到达远程，再单独推送 tag：

   ```sh
   git push origin main
   git tag v0.1.0
   git push origin v0.1.0
   ```

3. 在 GitHub Actions 查看 `Windows Release`。CI 只构建一次正式程序（含 TypeScript 类型检查），运行前端与 Go 单测，打包后用 `test-release.mjs --package-only`、`test-cli.mjs` 和 `test-mcp.mjs --offline-only` 验证产物。正式版才下载 NSIS；不启动桌面、不安装 WebView2，不构造旧 MSI 或演练升级。
4. 成功后自动创建对应 tag 的 Release，只上传 `Kern-<version>-windows-amd64-portable.zip` 与正式版 `Kern-<version>-windows-amd64-setup.exe`。RC 等版本仅上传 ZIP 并标为 prerelease。上传后核对远端文件列表、大小和 SHA-256，再发布 Release；此前保持 draft。新建草稿使用 GitHub 创建响应中的 Release ID；已有草稿从授权列表按精确 tag 查找。附件上传、校验与公开都使用该 ID，重试时不重复上传匹配的附件。若 build 已成功、只有 publish 失败且 artifact 尚有效，在原运行点 **Re-run failed jobs** 即可复用同一批包。
5. 新 Release 确认公开且文件完整后，自动删除所有更低 SemVer 版本的 Release 及附件，保留 Git tags 和源码历史。发布任务跨版本串行，迟到的低版本任务被拒绝。构建、上传或校验失败不会清理旧版本；若仅清理中途失败，可重跑发布 job，核对已公开包完全一致后继续删除，不覆盖包。非版本 Release 与未发布草稿不在清理范围。GitHub 自带的 Source code ZIP/TAR.GZ 由平台生成，不能作为普通附件删除。

已有 tag 需要补发时，将**工作流改动**推送到默认分支，然后打开 **Actions → Windows Release → Run workflow**，分支选 `main`，填入已有 tag。应用、安装定义、验证脚本、发布器和 Changelog 全部取该 tag 的同一提交；不会从 `main` 替换脚本。若需要修改的是 tag 内的程序或脚本，请发新版本，不移动旧 tag。旧运行的 **Re-run failed jobs** 仍使用原工作流。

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
