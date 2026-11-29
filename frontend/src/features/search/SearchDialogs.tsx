import { useEffect, useId, useRef, useState } from 'react'
import { FileText, Search } from 'lucide-react'
import { useAppStore } from '../../app/store'
import { platform } from '../../platform'
import { isInsideDirectory } from '../../platform/contract'
import type { QuickFile, SearchResults } from '../../platform/contract'
import { Popover } from '../../ui/Popover'

function Highlight({ text, query }: { text: string; query: string }) {
  const index = query ? text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase()) : -1
  if (index < 0) return text
  return <>{text.slice(0, index)}<mark>{text.slice(index, index + query.length)}</mark>{text.slice(index + query.length)}</>
}
const pathKey = (path: string) => path.replaceAll('\\', '/').toLowerCase()
const matchesName = (file: QuickFile, query: string) => {
  const text = `${file.name} ${file.path ?? ''}`.toLocaleLowerCase()
  let position = 0
  for (const char of query.trim().toLocaleLowerCase()) {
    position = text.indexOf(char, position)
    if (position < 0) return false
    position++
  }
  return true
}
const emptyResults = (): SearchResults => ({ matches: [], truncated: false, skipped: 0 })

export function SearchDialogs() {
  const s = useAppStore()
  const full = s.overlay === 'search'
  const open = full || s.overlay === 'quick' || s.overlay === 'open'
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const [found, setFound] = useState<SearchResults>(emptyResults)
  const [files, setFiles] = useState<QuickFile[]>([])
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'partial' | 'error'>('idle')
  const [indexRevision, setIndexRevision] = useState(0)
  const results = useRef<HTMLDivElement>(null)
  const resultsId = useId()
  useEffect(() => { setQuery(''); setSelected(0); setFound(emptyResults()); setFiles([]); setSearchState('idle') }, [s.overlay])
  useEffect(() => {
    if (!open) return
    let disposed = false
    let unsubscribe: (() => void) | undefined
    void platform.onSearchIndexChanged?.(() => setIndexRevision(value => value + 1)).then(off => {
      if (disposed) off(); else unsubscribe = off
    }).catch(() => setSearchState('error'))
    return () => { disposed = true; unsubscribe?.() }
  }, [open])
  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    setFound(emptyResults()); setFiles([]); setSelected(0)
    if (s.visibilityChanging) { setSearchState('loading'); return () => abort.abort() }
    if (full && !query.trim()) { setSearchState('idle'); return }
    setSearchState('loading')
    const timer = setTimeout(() => {
      const run = async () => {
        const documents = Object.values(s.documents)
        if (full) {
          const searchable = platform.kind === 'wails' ? s.tabs.map(id => s.documents[id])
            : documents.filter(doc => s.tabs.includes(doc.id) || s.directories.some(dir => isInsideDirectory(doc.path, dir.path)))
          let early: SearchResults['matches'] = []
          const response = await platform.searchContent(searchable, query, abort.signal, matches => {
            if (abort.signal.aborted) return
            early = matches
            setFound({matches, skipped: 0, truncated: false}); setSearchState('partial')
          })
          if (!abort.signal.aborted) {
            setFound(response)
            // Keep the selected hit when the final, sorted result replaces the partial page.
            setSelected(index => {
              const hit = early[index]
              return hit ? Math.max(0, response.matches.findIndex(m => m.documentId === hit.documentId && m.path === hit.path && m.lineNumber === hit.lineNumber)) : 0
            })
          }
        } else {
          const indexed = await platform.quickOpen?.(query, abort.signal) ?? []
          const candidates: QuickFile[] = documents.filter(doc => platform.kind === 'wails'
            ? s.tabs.includes(doc.id) : s.tabs.includes(doc.id) || doc.modTime > 0 || s.directories.some(dir => isInsideDirectory(doc.path, dir.path)))
            .map(doc => ({ documentId: doc.id, name: doc.name, path: doc.path }))
          // Desktop recent paths are filtered by the same native hidden policy.
          const recent: QuickFile[] = platform.kind === 'wails' ? [] : s.recentPaths.map(path => ({ path, name: path.split(/[\\/]/).at(-1) ?? path }))
          const seen = new Set<string>()
          const merged = [...candidates.filter(file => matchesName(file, query)), ...indexed, ...recent.filter(file => matchesName(file, query))]
            .filter(file => {
              const key = file.path ? pathKey(file.path) : file.documentId!
              if (seen.has(key)) return false
              seen.add(key); return true
            }).slice(0, 50)
          if (!abort.signal.aborted) setFiles(merged)
        }
        if (!abort.signal.aborted) setSearchState('idle')
      }
      void run().catch(() => { if (!abort.signal.aborted) { setFound(emptyResults()); setFiles([]); setSearchState('error') } })
    }, full ? 20 : 0)
    return () => { abort.abort(); clearTimeout(timer) }
  }, [query, full, open, indexRevision, s.documents, s.tabs, s.directories, s.recentPaths, s.config?.showHidden, s.visibilityChanging])
  useEffect(() => { results.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [selected])
  const count = full ? found.matches.length : files.length
  const openSelected = (index: number) => {
    if (searchState !== 'idle' && searchState !== 'partial') return
    const result = full ? found.matches[index] : files[index]
    if (!result) return
    const line = 'lineNumber' in result ? result.lineNumber : undefined
    const current = useAppStore.getState()
    const id = result.documentId && current.tabs.includes(result.documentId) ? result.documentId
      : current.tabs.find(tab => result.path && current.documents[tab].path && pathKey(current.documents[tab].path!) === pathKey(result.path))
    if (id) current.openDocument(id, line)
    else if (platform.kind === 'wails' && result.path) void current.openPath(result.path, line)
    else if (result.documentId) current.openDocument(result.documentId, line)
  }
  return <Popover open={open} onClose={() => s.openOverlay(null)} label={full ? '全文搜索' : s.overlay === 'open' ? '打开文件' : '快速打开'}
    anchor={`[data-popover-anchor="${full ? 'search' : s.overlay === 'open' ? 'open' : 'quick'}"]`}
    className={`search-popover ${full ? 'full-search' : ''}`}>
    <div className="search-input-row">
      <Search size={14} />
      <input role="combobox" aria-label={full ? '搜索文档内容' : '搜索文件名'} aria-autocomplete="list" aria-expanded={open}
        aria-controls={resultsId} aria-activedescendant={count && selected < count ? `${resultsId}-${selected}` : undefined}
        placeholder={full ? '搜索文档内容…' : '搜索文件名…'} value={query} autoComplete="off"
        onChange={e => { setQuery(e.target.value); setSelected(0); setFound(emptyResults()); setFiles([]); setSearchState('loading') }} onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setSelected(index => count ? (index + (e.key === 'ArrowDown' ? 1 : -1) + count) % count : 0) }
          if (e.key === 'Home' && e.ctrlKey) { e.preventDefault(); setSelected(0) }
          if (e.key === 'End' && e.ctrlKey) { e.preventDefault(); setSelected(Math.max(count - 1, 0)) }
          if (e.key === 'Enter') { e.preventDefault(); openSelected(selected) }
        }} />
      <button className="search-escape" onClick={() => s.openOverlay(null)} aria-label="关闭搜索">Esc</button>
    </div>
    <div className="search-results" ref={results} id={resultsId} role="listbox" aria-label="搜索结果" aria-busy={searchState === 'loading' || searchState === 'partial'}>
      {full ? found.matches.map((match, index) => <button type="button" role="option" tabIndex={-1} id={`${resultsId}-${index}`}
        aria-selected={index === selected} className="search-result full-result" key={`${match.documentId}-${match.path}-${match.lineNumber}`}
        title={`${match.path || match.fileName}:${match.lineNumber}\n${match.preview}`} onMouseEnter={() => setSelected(index)} onClick={() => openSelected(index)}>
        <FileText size={14} /><span className="result-name">{match.fileName}</span><span className="result-line">{match.lineNumber}</span>
        <span className="result-preview"><Highlight text={match.preview} query={query.trim()} /></span>
      </button>) : files.map((file, index) => <button type="button" role="option" tabIndex={-1} id={`${resultsId}-${index}`}
        aria-selected={index === selected} className="search-result" key={file.path ?? file.documentId} title={file.path ?? file.name}
        onMouseEnter={() => setSelected(index)} onClick={() => openSelected(index)}>
        <FileText size={14} /><span className="result-name"><Highlight text={file.name} query={query.trim()} /></span>
      </button>)}
    </div>
    {(searchState !== 'idle' || !count || (full && (found.truncated || found.skipped > 0))) && <div className="search-message" role="status">
      {searchState === 'error' ? '搜索失败，请重新输入以重试。' : searchState === 'loading' || searchState === 'partial' ? '搜索中…'
        : found.truncated ? '显示前 500 处匹配，请缩小搜索范围。'
        : !count ? query ? `没有匹配结果${found.skipped ? ` · 已跳过 ${found.skipped} 个过大或不可读文件` : ''}` : full ? '输入关键词' : '没有可打开的文档'
        : `已跳过 ${found.skipped} 个过大或不可读文件`}
    </div>}
  </Popover>
}
