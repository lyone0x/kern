# README visual assets

- `workspace-light.png` / `workspace-dark.png`: captured from the actual Windows Wails/WebView2 application at 1280 × 820 CSS pixels, native 200% scaling (2560 × 1640 image pixels). The current application interface is Chinese. The English sample notes and the disposable `D:\Kern Demo` folders were created for this capture; no personal notes or settings are shown. Both images use the same document and application layout, with only the theme changed. No UI text or controls were composited into the images.
- `agent-flow[-zh]-light.svg` / `agent-flow[-zh]-dark.svg`: online and offline routing, with CSS-only flow animation and a `prefers-reduced-motion` fallback. The `-zh` pair is used by the Chinese README.
- `benchmark[-zh]-light.svg` / `benchmark[-zh]-dark.svg`: archived measured values and product targets in [BENCHMARKS.md](../BENCHMARKS.md). These belong to the measurement guide, not the product README. Each metric starts at zero and has its own scale; there is no competitor series.

README language selection uses ordinary text links, with no generated button assets.

SVGs use the documented Kern palettes and system fonts, with no scripts, external fonts, gradients or shadows. Regenerate them from the repository root with `node scripts/readme-assets.mjs`; numerical bars read [benchmarks.json](../benchmarks.json). The 48px brand mark is referenced directly from the existing [brand asset](../../frontend/public/icons/kern-full.svg).
