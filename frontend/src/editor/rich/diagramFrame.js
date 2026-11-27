// Runs ONLY in the opaque-origin sandbox created by diagram.ts (no Wails APIs).
let queue = Promise.resolve()
addEventListener('message', event => {
  if (event.source !== parent || !event.ports[0]) return
  const { source, colors, dark, id } = event.data
  const port = event.ports[0]
  queue = queue.then(async () => {
    try {
      // Notes supply diagram text, never runtime configuration.
      if (/^\s*---|%%\s*\{/.test(source)) throw new Error('config')
      const engine = globalThis.mermaid
      engine.initialize({ startOnLoad: false, theme: 'base', securityLevel: 'strict', suppressErrorRendering: true,
        maxTextSize: 50000, flowchart: { htmlLabels: false }, htmlLabels: false,
        themeVariables: { darkMode: dark, background: 'transparent', mainBkg: colors.card, primaryColor: colors.card,
          primaryTextColor: colors.text, primaryBorderColor: colors.accent, secondaryColor: colors.tint, tertiaryColor: colors.card,
          lineColor: colors.muted, textColor: colors.text, edgeLabelBackground: colors.card, fontFamily: 'Segoe UI, sans-serif' } })
      const { svg } = await engine.render(`kernDiagram${id}`, source)
      const image = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
      const width = Number(image.getAttribute('viewBox')?.split(/\s+/)[2])
      port.postMessage({ svg, width })
    } catch { port.postMessage({ error: true }) }
    finally { port.close() }
  })
})
