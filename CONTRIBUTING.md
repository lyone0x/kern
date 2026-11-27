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

## 设计依据

公开范围与限制以 [发行说明](guide/RELEASE_NOTES.md) 为入口，Agent 行为以 [英文技能](skills/kern/SKILL.md) 为入口。维护者的详细需求、设计和验收文档保存在本地 `docs/`，不作为克隆后构建的前置依赖。

## 性能验收

采集口径、样本数、阈值、复测步骤与当前探针边界见 [性能测试规则](guide/BENCHMARKS.zh-CN.md#通过规则)。采集成功、功能通过和性能达标分别判定；tag 工作流不执行硬件性能门槛。

## 本地 Windows 发行包

`make build` 仍只生成 `dist/kern.exe`、`dist/kern-cli.exe`。需要分发时，另安装 WiX Toolset **3.14.1**（仅打包机需要），将 `candle.exe` 与 `light.exe` 加入 PATH 或把目录赋给 `KERN_WIX_BIN`，再运行 `make package`。`release/` 包含当前版本的 Windows x64 MSI、便携 ZIP、双 exe 、Apache-2.0 许可证和覆盖所有产物的 SHA-256；重新打包会清理旧产物。预发布版本只提供 ZIP/双 exe，避免 MSI 的三段数字版本比较把 RC 与正式版混为同一版本；本地候选包未签名或对外发布。GUI 嵌入 7 帧品牌图标和 Per-Monitor V2 清单。运行需要 Windows 10/11 x64 与 WebView2，不需要 Go、Node 或 WiX。

- **便携**：将 ZIP 解压到任意可写目录再启动，保留 `portable.flag`；首次使用在程序旁生成 `data/`，移动时一起带走。
- **安装**：MSI 只安装到当前用户。默认将 Kern 添加为 `.md` 的“打开方式”选项，不改已有默认应用；若想默认用 Kern，请在 Windows 中自行选择。静默安装可用 `msiexec /i "路径\Kern-版本-windows-amd64.msi" /qn ADDLOCAL=Core` 跳过打开方式注册。卸载只移除安装文件和 Kern 的注册，不删除笔记或应用数据。
- **门禁**：`node scripts/test-release.mjs` 检查哈希、两种包内容、嵌入资源并启动发行 GUI/CLI。`make dev` 后运行 `node scripts/test-mcp.mjs`、`node scripts/test-agent.mjs`、`node scripts/test-agent-space.mjs`、`node scripts/test-search-ui.mjs`、`node scripts/measure-editor.mjs` 做可观测桌面回归。各 GUI 测试须依次执行，先正常关闭自己的 Kern 窗口。公开的未完成项见 [发行说明](guide/RELEASE_NOTES.md)；维护者可将本机性能与 DPI 证据保存在本地 `docs/`。

## 推送 tag 自动发布

[Windows Release 工作流](.github/workflows/release.yml) 在推送 `v*` tag 时启动，也支持手动运行已有 tag。版本必须为 `v0.1.0` 或 `v0.1.0-rc.1` 这样的 SemVer（Windows MSI 范围为 `255.255.65535`，不接受 `+build`）。工作流先将 tag 解析为固定 commit，构建与发布都检出该 commit，统一注入 GUI、CLI/MCP、关于浮层、Windows 版本资源与包名。

1. 将源码、`.github/`、`scripts/`、`skills/`、`guide/`、`integrations/` 和锁文件提交到仓库。`dist/`、`release/`、测试运行数据不提交。
2. 先推送分支，让工作流文件到达远程，再单独推送 tag：

   ```sh
   git push origin main
   git tag v0.1.0
   git push origin v0.1.0
   ```

3. 在 GitHub Actions 查看 `Windows Release`。Windows runner 先执行静态/单元检查、真实 WebView2 桌面与 CLI/MCP 回归，再构建发行版和检验包；任何一步失败均不发布。
4. 成功后自动创建对应 tag 的 Release，上传 `kern.exe`、`kern-cli.exe`、`Kern-<version>-windows-amd64-portable.zip`、正式版 MSI、`LICENSE` 和 `.sha256`。RC 等版本自动标记为 prerelease。上传完成前保持 draft；重跑可继续未发布的 draft，已公开的版本不覆写，修正应使用新 tag。

若 tag 已存在但 Actions 没有运行记录，先确保默认分支包含上述工作流，然后打开 **Actions → Windows Release → Run workflow**，分支选 `main`，`tag` 填 `v0.1.0`（或要补发的已有版本）。手动运行会构建该 tag 的源码及 Changelog，不会使用 `main` 的应用代码。无需删除或重打 tag。已有失败运行可以用 **Re-run failed jobs** 重试；已公开的 Release 仍不能覆盖。tag 推送成功不代表构建已经执行，应以 Actions 中的运行记录为准。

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
