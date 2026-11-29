# Kern performance measurements

[English](BENCHMARKS.md) | [简体中文](BENCHMARKS.zh-CN.md)

These are local observations from the release checks, not performance guarantees. The archived chart compares Kern with **product targets**, not with another editor. No comparable Electron-editor measurements have been collected.

## 0.3.0 candidate measurements

The final local candidate was checked on Windows 11 build 26100, Core Ultra 7 255H, WebView2 158.0.4370.45 and native 200% scaling, using Node 24.22.3 to drive the tests. [All recorded samples](benchmarks-0.3.0.json) include the initial runs and the investigation; failed samples have not been discarded.

| Measurement | Final samples | Budget result |
| --- | --- | --- |
| New process to restored body | 1,641.9 ms, one run | ≤350 ms — not met |
| Second instance to body | 435.0 ms, one run | ≤80 ms — not met |
| GUI + WebView2 private working set | 194.7 MB, all 7 processes | ≤120 MB — not met |
| Standalone CLI read / outline / patch | 298.9–352.8 / 307.7–355.4 / 307.3–369.7 ms; 5 each | ≤30 ms — not met |
| Quick open, top 50 of 10,000 files | 19.7 / 16.2 / 14.3 / 16.5 / 11.7 ms | ≤15 ms — not met |
| Full-text first result, 256 files | 102.4 / 94.9 / 89.4 ms | ≤150 ms — met in this run |
| Large file editable, 3 distinct files | 51.8 / 30.1 / 29.3 ms | <50 ms — not met |
| Two-second scroll callback probe | 146.6 callbacks/s, p95 6.2 ms, 74 rendered lines | Callback budget met; not GPU frame evidence |

Closing the release window left zero child processes. Functional, installation and recovery checks passed, but the performance checker still exits 1. These budgets remain open work.

Before deferring the source grammar load, first large-file opening took 73.1 and 75.3 ms in two runs. The first check after the change recorded 47.9 ms; the final run recorded 51.8 ms. The improvement is not a claim that every run now meets the budget. The older 0.1.0 fixture's frontmatter forced its initial document into source mode, so its source editor was already loaded before the large-file timing. In 0.3.0 that document opens in editable preview. Keep this difference in mind when comparing first-use latency.

## Archived 0.1.0 environment and samples

Windows 11 x64 build 26100, Intel Core Ultra 7 255H, approximately 32 GB RAM, WebView2 158, native 200% display scaling (192 DPI). All documents were generated test fixtures; no personal notes were used. The [machine-readable samples](benchmarks.json) retain the measurements used by the chart.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/benchmark-dark.svg">
  <img src="assets/benchmark-light.svg" width="100%" alt="Archived startup, memory and large-file measurements against product targets">
</picture>

| Measurement | Samples | Chart value | Target |
| --- | --- | --- | --- |
| New process to restored document text | 1,585.5894 ms; 1 release run, 3 tabs | 1,586 ms | ≤350 ms — not met |
| Idle private working set | 192,102,400 bytes; same run, 7 processes | 192.1 MB | ≤120 MB — not met |
| Open a large document | 41.8 / 29.9 / 28.4 ms; 3 distinct files | Median 29.9 ms | <50 ms — all 3 samples met |
| Second process to newly opened document text | 412.6898 ms; 1 release run | Not plotted | ≤80 ms — not met |
| Filename search, 10,000 files, top 50 results | 12.2 / 12.0 / 9.9 / 10.2 / 10.6 ms | Not plotted | ≤15 ms — all 5 samples met |
| Full-text search, first visible result, 256 files | 97.5 / 81.4 / 147.9 ms | Not plotted | ≤150 ms — all 3 samples met |
| Standalone CLI read | 338.83 / 368.50 / 330.66 / 298.99 / 316.92 ms | Not plotted | ≤30 ms — not met |
| Standalone CLI outline | 280.95 / 354.81 / 314.85 / 297.25 / 270.50 ms | Not plotted | ≤30 ms — not met |
| Standalone CLI section patch | 309.88 / 389.25 / 268.34 / 289.54 / 294.40 ms | Not plotted | ≤30 ms — not met |

Startup, memory, second-instance and CLI measurements came from the same release-package run. Search and large-file measurements came from the preceding editor regression run, using a development host with the production frontend and a local inspection port. They are separate sessions, not one simultaneous workload. The screenshot session was a third, independent run and did not produce benchmark data.

## What is timed

- **Startup:** a new GUI process and WebView profile, with three ordinary documents restored. Timing stops when native UI Automation reads the expected text inside an enabled editor, not when a window handle first exists. OS caches were not flushed, so this is not a storage cold-cache claim.
- **Memory:** after four seconds idle, sum private working sets for the GUI and all six WebView2 children. MB means 1,000,000 bytes. The same run's total working set was 494,374,912 bytes; that includes shared pages and is not added to the private figure.
- **Large file:** from a file-tree click to the target source editor being editable and showing its unique first line. Each file has 6,002 lines and 642,013 UTF-8 bytes. Three different files were opened. Full syntax analysis may finish later; this metric is not a complete-highlight timing or a GPU frame-rate claim.
- **Search:** from input to the required results entering the native WebView DOM. Filename search waits for 50 rows; full-text search waits for the first result, not the whole scan. The full-text fixture contains 256 files plus open tabs.
- **CLI:** launching a separate executable, receiving its complete JSON result, and exiting. This includes authorization and, where relevant, version checks, snapshots and writes; it is not the latency of a call through an already-running MCP server.

Each chart row uses its own axis, starting at zero. The actual and target bars within a row share that axis. Large-file target 50 ms is a threshold requiring strictly less than 50 ms. Startup and memory show a single run; the file-open value is the median of its three recorded samples. No best-only selection or synthetic competitor baseline is used.

## Acceptance rules

The current checker evaluates **every recorded trial**. One slow trial fails the metric; a chart median is for presentation and never replaces the sample-by-sample decision. All values must be finite and positive, and each metric must include at least the following sample count:

| Metric | Minimum per run | Budget |
| --- | --- | --- |
| New-process startup to restored body | 1 | ≤350 ms |
| Second-instance activation to new body | 1 | ≤80 ms |
| GUI + all WebView2 private working sets | 1 full process-tree snapshot, 3 open tabs | ≤120 MB |
| Offline CLI read / outline / patch | 5 for **each** command | ≤30 ms each |
| Quick open, top 50 of 10,000 files | 5 | ≤15 ms each |
| Full-text first result in 256-file fixture | 3 | ≤150 ms each |
| Large file editable | 3 distinct files | <50 ms each |
| Large-file scrolling | 1 continuous 2-second session | rAF ≥60 callbacks/s and p95 callback interval ≤1000/60 ms |

A valid run also requires zero residual desktop children after closing; a sampled WebView2 process tree with a private-memory counter for every process; matching native DPI between the release and editor runs; `nativeDpi === devicePixelRatio × 96`; and a test file meeting both 524,288 bytes and 5,000 lines. Product fallback uses either size **or** line threshold; the benchmark fixture deliberately meets both. The scroll collector verifies actual scrolling and a bounded number of rendered lines.

`node scripts/check-performance.mjs RELEASE_LOG EDITOR_LOG` prints per-metric `PASS`/`FAIL` and exits with status 1 if a valid metric fails. Missing or invalid samples also stop validation. It does not average failures away.

### What these checks establish

- Startup and memory currently have one observation per invocation; report that count. They are an engineering baseline, not a statistically stable p95 or cross-machine guarantee.
- Search timing starts **after the search popover opens** and ends at the expected DOM update. It excludes opening the popup and building the initial path index, and is not a compositor/pixel-presentation measurement. The filename index is allowed to initialize; files were just generated and OS caches are not flushed.
- The current full-text probe waits for **one result**. The product's broader first-screen requirement still needs a multi-result first-screen probe. Keep this distinction in reports.
- Scroll checks measure `requestAnimationFrame` callbacks and intervals, not actual GPU-presented frames or dropped-frame counts. They support a responsiveness check but do not alone prove sustained rendered 60 fps.
- A private working-set reading measures the memory baseline. It cannot diagnose a memory leak. Leak analysis needs a repeated workload and a trend after equivalent idle points, with retained-object or allocation investigation where appropriate.
- Timing comparisons should keep build, hardware, workload, monitor DPI and WebView2 version aligned. Do not run another Kern desktop, competing GUI tests, builds or heavy scans at the same time. Do not disable normal system protections to improve a score.

The tag workflow currently gates functionality, packaging and CLI/MCP integration. It **does not run the hardware-specific performance checker**, so a successful GitHub Release is not a declaration that all performance budgets passed. Native DPI/IME checks remain separate as well.

## Reproduce

Close personal Kern windows and use a disposable test workspace. From a configured Windows source checkout, run the editor and release collectors sequentially:

```powershell
make dev
node scripts/measure-editor.mjs --dpi 200 | Tee-Object -FilePath editor.log
if ($LASTEXITCODE -ne 0) { throw 'Editor measurement failed' }
make build
make package
node scripts/test-release.mjs | Tee-Object -FilePath release.log
if ($LASTEXITCODE -ne 0) { throw 'Release measurement failed' }
node scripts/check-performance.mjs release.log editor.log
```

Replace `200` with the actual monitor scaling (100, 125, 150 or 200); this parameter asserts the scale and does not set it. Use the same scaling for both collectors. Preserve all logs, record the environment, and repeat entire runs if you need a distribution. `make package` requires NSIS; see the contribution guide. Measurement collectors can finish successfully while the final budget checker fails.

The maintained checks are [release-package measurements](../scripts/test-release.mjs), [editor and search measurements](../scripts/measure-editor.mjs), and the [target evaluation](../scripts/check-performance.mjs). Build and execution instructions are in [CONTRIBUTING.en.md](../CONTRIBUTING.en.md). GUI tests run one at a time with isolated documents and application state. Hardware, OS load, antivirus, storage and WebView2 versions can materially affect results.

The chart does not imply complete v1.0 acceptance. See [known limitations](RELEASE_NOTES.en.md) for the remaining performance, DPI/IME and editing work.
