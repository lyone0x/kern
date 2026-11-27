import { useEffect, useState, type ComponentType } from 'react'
import type { EditorMode } from '../platform/contract'
import type { EditorHandle, EditorViewport, Heading } from './contract'

interface Props {
  content: string
  documentPath: string | null
  largeFile: boolean
  onChange(text: string): void
  onHeadings(headings: Heading[]): void
  onReady(editor: EditorHandle | null): void
  onDispose(view: EditorViewport): void
}
const loaded: Partial<Record<EditorMode, ComponentType<Props>>> = {}
const pending: Partial<Record<EditorMode, Promise<ComponentType<Props>>>> = {}
function load(mode: EditorMode) {
  return pending[mode] ??= (mode === 'source' ? import('./source/SourceEditor') : import('./rich/RichEditor'))
    .then(module => (loaded[mode] = module.default))
    .finally(() => { delete pending[mode] })
}

/** EditorHost keys the session by document and mode. Reveal it immediately
 * when the module loads; an unmounted session must not install a late editor. */
export function SessionEditor({ mode, ...props }: Props & { mode: EditorMode }) {
  const [Editor, setEditor] = useState<ComponentType<Props> | undefined>(() => loaded[mode])
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (Editor) return
    let mounted = true
    void load(mode).then(
      component => { if (mounted) setEditor(() => component) },
      () => { if (mounted) setFailed(true) },
    )
    return () => { mounted = false }
  }, [mode, Editor, attempt])
  if (Editor) return <Editor {...props} />
  if (failed) return <div className="editor-banner error" role="alert">
    <span>编辑器未能加载，文档内容已保留。</span>
    <button onClick={() => { setFailed(false); setAttempt(n => n + 1) }}>重试</button>
  </div>
  return <div className="editor-loading">正在打开文档…</div>
}
