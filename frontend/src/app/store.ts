import { create } from 'zustand'
import { bodySize, paneWidth, previewPreferences, rememberReading, type Side } from './readingLayout'
import { createFixtures, mountedDirs } from '../dev/fixtures'
import { platform } from '../platform'
import { appError, isInsideDirectory } from '../platform/contract'
import type { AppConfig, DocumentPayload, EditorMode, MountedDir, SavedSession, Theme, TreeEntry, WidthMode } from '../platform/contract'

import { awaitingReview, useAgent } from './agentState'

export interface DocumentSession extends DocumentPayload {
  agentGuard?: string
  savedContent: string
  revision: number
  reloadVersion: number
  mode: EditorMode
  saveState: 'idle' | 'saving' | 'error'
  error?: string
  assetPending?: boolean
  assetError?: string
  externalContent?: string
  externalVersion?: string
  externalDocument?: DocumentPayload
  externalDeleted?: boolean
  externalError?: string
  externalChecking?: boolean
}
export type Overlay = 'quick' | 'search' | 'about' | 'preview' | 'open' | null
export type PreviewScene = 'normal' | 'empty' | 'detached' | 'large' | 'conflict' | 'save-error'
const desktop = platform.kind === 'wails'
const narrowWorkspace = () => typeof window !== 'undefined' && window.innerWidth < 1024
const showFileTree = () => ({ leftOpen: true, ...(narrowWorkspace() ? { rightOpen: false } : {}) })
/** Metadata is supported by preview; the large-file route remains independent. */
const modeFor = (doc: Pick<DocumentPayload, 'content' | 'forceCM6'>, preferred: EditorMode) => ({ mode: doc.forceCM6 ? 'source' as const : preferred })
const toSession = (doc: DocumentPayload): DocumentSession => ({
  ...doc, savedContent: doc.content, revision: 0, reloadVersion: 0, saveState: 'idle', ...modeFor(doc, 'wysiwyg'),
})
const initialDocuments = () => Object.fromEntries(createFixtures().map(d => [d.id, toSession(d)]))
export const isDirty = (doc: DocumentSession) => doc.content !== doc.savedContent || doc.externalDeleted === true
const pathKey = (path: string) => path.replaceAll('\\', '/').toLowerCase()

interface AppState {
  documents: Record<string, DocumentSession>
  tabs: string[]
  recentPaths: string[]
  activeId: string | null
  directories: MountedDir[]
  expandedDirs: string[]
  treeRevision: number
  treeChanges: Record<string, number>
  watchError: string | null
  watchRevision: number
  composing: boolean
  fileOperation: string | null
  theme: Theme
  width: WidthMode
  fontSize: number
  leftWidth: number
  rightWidth: number
  leftOpen: boolean
  rightOpen: boolean
  overlay: Overlay
  closeRequest: string | null
  closingWindow: boolean
  updating: boolean
  preparingUpdate: boolean
  closeQueue: string[]
  startup: 'loading' | 'ready' | 'error'
  startupError: string | null
  config: AppConfig | null
  visibilityChanging: boolean
  setShowHidden(show: boolean): Promise<void>
  findOpen: boolean
  toast: string | null
  pendingLine: number | null
  initialize(): Promise<void>
  setTheme(theme: Theme): void
  setWidth(width: WidthMode): void
  setFontSize(size: number): void
  setPaneWidth(side: Side, width: number): void
  setAutoSave(enabled: boolean): void
  refreshDocument(id: string): Promise<void>
  togglePane(side: 'left' | 'right'): void
  openOverlay(overlay: Overlay): void
  notify(message: string | null): void
  openDocument(id: string, line?: number): void
  openPath(path: string, line?: number): Promise<void>
  chooseFile(): Promise<void>
  newDocument(): void
  applyReviewedDraft(id: string, content: string): void
  editDocument(id: string, content: string): void
  saveDocument(id: string, saveAs?: boolean, automatic?: boolean): Promise<boolean>
  requestClose(id: string): void
  requestCloseTabs(ids: string[]): void
  closeDocument(id: string, discard?: boolean): void
  cancelClose(): void
  requestCloseWindow(): void
  requestUpdate(): Promise<void>
  finishCloseWindow(): Promise<void>
  toggleMode(): void
  syncRoots(paths: string[]): void
  toggleFolder(path: string): void
  createEntry(parent: string, name: string, isDir: boolean): Promise<TreeEntry>
  renameEntry(path: string, name: string): Promise<void>
  trashEntry(path: string): Promise<void>
  revealEntry(path: string): void
  toggleDirectory(id: string): void
  removeDirectory(id: string): void
  mountDirectory(): void
  pinDocument(id: string): void
  setFindOpen(open: boolean): void
  resolveConflict(id: string, reload: boolean): void
  loadScene(scene: PreviewScene): void
}
let nextId = 1
let opening = 0
let initializing: Promise<void> | null = null
const externalRequests = new Map<string, number>()

export function sessionSnapshot(s: AppState): SavedSession {
  return {
    tabs: s.tabs.flatMap(id => s.documents[id]?.path ? [s.documents[id].path!] : []),
    recentPaths: s.recentPaths,
    activePath: s.activeId ? s.documents[s.activeId]?.path ?? '' : '',
    collapsedRoots: s.directories.filter(d => d.collapsed).map(d => d.path),
    expandedDirs: s.expandedDirs,
    leftOpen: s.leftOpen, rightOpen: s.rightOpen, leftWidth: s.leftWidth, rightWidth: s.rightWidth,
  }
}
export const useAppStore = create<AppState>((set, get) => ({
  documents: desktop ? {} : initialDocuments(), tabs: desktop ? [] : ['arch', 'release', 'detached', 'log'], activeId: desktop ? null : 'arch',
  directories: desktop ? [] : structuredClone(mountedDirs), expandedDirs: [], treeRevision: 0, treeChanges: {}, watchError: null, watchRevision: 0, composing: false, fileOperation: null,
  theme: typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  ...(desktop ? { width: 'standard' as const, fontSize: 15, leftWidth: 236, rightWidth: 210 } : previewPreferences()), leftOpen: typeof window === 'undefined' || window.innerWidth >= 1024,
  rightOpen: typeof window === 'undefined' || window.innerWidth >= 1140,
  overlay: null, closeRequest: null, closingWindow: false, updating: false, preparingUpdate: false, closeQueue: [], startup: desktop ? 'loading' : 'ready', startupError: null, config: null,
  findOpen: false, toast: null, pendingLine: null, recentPaths: [], visibilityChanging: false,
  async initialize() {
    if (!platform.loadState || get().startup === 'ready') return
    if (initializing) return initializing
    initializing = (async () => {
      set({ startup: 'loading', startupError: null })
      try {
        const { config, session, initialPaths } = await platform.loadState!()
        const documents: Record<string, DocumentSession> = {}
        const tabs: string[] = []
        const failures: string[] = []
        // Bound simultaneous disk/bridge reads. Publish in the saved order,
        // independent of reply timing, and do not reread a restored launch file.
        const paths = [...new Map([...session.tabs, ...initialPaths].map(path => [pathKey(path), path])).values()]
        const idByPath = new Map<string,string>()
        for (let i = 0; i < paths.length; i += 4) {
          const batch = paths.slice(i, i + 4)
          const results = await Promise.allSettled(batch.map(path => platform.openDocument!(path)))
          results.forEach((result, j) => {
            const path = batch[j]
            if (result.status === 'rejected') { failures.push(`${path}: ${appError(result.reason).message}`); return }
            const doc = result.value
            if (!documents[doc.id]) { documents[doc.id] = toSession(doc); tabs.push(doc.id) }
            idByPath.set(pathKey(path), doc.id)
          })
        }
        const launchedId = initialPaths.map(path => idByPath.get(pathKey(path))).reverse().find(id => id !== undefined)
        const restoredActive = tabs.find(id => pathKey(documents[id].path!) === pathKey(session.activePath))
        const activeId = launchedId ?? restoredActive ?? tabs[0] ?? null
        document.documentElement.dataset.theme = config.theme
        set({ documents, tabs, activeId, config, recentPaths: session.recentPaths ?? [], theme: config.theme, width: config.width,
          directories: config.roots.map(path => ({ id: pathKey(path), path, name: path.split(/[\\/]/).at(-1) || path, collapsed: session.collapsedRoots.includes(path) })),
          expandedDirs: session.expandedDirs ?? [], fontSize: bodySize(config.fontSize),
          leftWidth: paneWidth('left', session.leftWidth), rightWidth: paneWidth('right', session.rightWidth),
          leftOpen: session.leftOpen, rightOpen: session.rightOpen && !(session.leftOpen && narrowWorkspace()), startup: 'ready',
          startupError: failures.length ? `部分文档未能恢复：${failures.join('；')}` : null })
      } catch (error) { set({ startup: 'error', startupError: appError(error).message }) }
    })().finally(() => { initializing = null })
    return initializing
  },
  setTheme(theme) {
    if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme
    if (!desktop) { try { localStorage.setItem('kern.preview.theme', theme) } catch { /* Optional browser preferences. */ } }
    set({ theme })
  },
  setWidth(width) { set({ width }); if (!desktop) rememberReading(get()) },
  setFontSize(value) {
    const fontSize = bodySize(value)
    set(s => ({ fontSize, config: s.config ? { ...s.config, fontSize } : null })); if (!desktop) rememberReading(get())
  },
  setPaneWidth(side, value) {
    const width = paneWidth(side, value)
    set(side === 'left' ? { leftWidth: width } : { rightWidth: width }); if (!desktop) rememberReading(get())
  },
  setAutoSave(enabled) { set(s => ({ config: s.config ? { ...s.config, autoSave: enabled } : null })) },
  async setShowHidden(show) {
    if (get().visibilityChanging || !get().config || !platform.setShowHidden) return
    set({ visibilityChanging: true })
    try {
      await platform.setShowHidden(show)
      set(s => ({ config: s.config ? { ...s.config, showHidden: show } : null, treeRevision: s.treeRevision + 1 }))
    } catch (error) { get().notify(appError(error).message) }
    finally { set({ visibilityChanging: false }) }
  },
  async refreshDocument(id) {
    const original = get().documents[id]
    if (!original?.path || !platform.openDocument || !get().tabs.includes(id)) return
    const path = original.path
    const request = (externalRequests.get(id) ?? 0) + 1
    externalRequests.set(id, request)
    set(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], externalChecking: true } } }))
    const current = () => externalRequests.get(id) === request && get().tabs.includes(id) && get().documents[id]?.path === path
    try {
      const disk = await platform.openDocument(path)
      if (!current()) return
      set(s => {
        const doc = s.documents[id]
        if (disk.version === doc.version) return { documents: { ...s.documents, [id]: { ...doc,
          readOnly: disk.readOnly, externalChecking: false, externalDeleted: false, externalError: undefined } } }
        if (isDirty(doc) || doc.saveState === 'saving' || s.composing) return { documents: { ...s.documents, [id]: { ...doc,
          externalChecking: false, externalContent: disk.content, externalVersion: disk.version, externalDocument: disk,
          externalDeleted: false, externalError: undefined } } }
        return { documents: { ...s.documents, [id]: { ...doc, ...disk, id, savedContent: disk.content,
          reloadVersion: doc.reloadVersion + 1, ...modeFor(disk, doc.mode), saveState: 'idle',
          externalChecking: false, externalDeleted: false, externalError: undefined, externalContent: undefined,
          externalVersion: undefined, externalDocument: undefined, error: undefined } } }
      })
    } catch (error) {
      if (!current()) return
      const failure = appError(error)
      set(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], externalChecking: false,
        externalDeleted: failure.code === 'NOT_FOUND', externalError: failure.code === 'NOT_FOUND' ? undefined : failure.message } } }))
    }
  },
  togglePane(side) {
    const narrow = narrowWorkspace()
    if (side === 'left') set(s => ({ leftOpen: !s.leftOpen, ...(narrow && !s.leftOpen ? { rightOpen: false } : {}) }))
    else set(s => ({ rightOpen: !s.rightOpen, ...(narrow && !s.rightOpen ? { leftOpen: false } : {}) }))
  },
  openOverlay(overlay) {
    if (desktop && overlay === 'open') { void get().chooseFile(); return }
    set({ overlay })
  },
  notify: toast => set({ toast }),
  openDocument(id, line) {
    const doc = get().documents[id]
    if (!doc) return
    if (desktop && doc.path && !get().tabs.includes(id)) { void get().openPath(doc.path, line); return }
    opening++
    set(s => ({ activeId: id, tabs: s.tabs.includes(id) ? s.tabs : [...s.tabs, id], overlay: null, pendingLine: line ?? null,
      recentPaths: doc.path ? [doc.path, ...s.recentPaths.filter(path => pathKey(path) !== pathKey(doc.path!))].slice(0, 50) : s.recentPaths,
      ...(line ? { documents: { ...s.documents, [id]: { ...s.documents[id], mode: 'source' } } } : {}),
      ...(narrowWorkspace() ? { leftOpen: false, rightOpen: false } : {}),
    }))
  },
  async openPath(path, line) {
    if (!platform.openDocument) return
    const blocked = () => get().fileOperation && isInsideDirectory(path, get().fileOperation!)
    if (blocked()) return get().notify('文件操作尚未完成，请稍后打开。')
    const operationRevision = get().treeRevision
    const request = ++opening
    const open = get().tabs.find(id => get().documents[id].path && pathKey(get().documents[id].path!) === pathKey(path))
    if (open) return get().openDocument(open, line) // even a moved file may still have a live draft
    try {
      const doc = await platform.openDocument(path)
      if (blocked() || operationRevision !== get().treeRevision) return
      // Saving an untitled document keeps its editor identity. Reuse it by canonical path.
      const existing = Object.values(get().documents).find(d => d.path && pathKey(d.path) === pathKey(doc.path!))
      const id = existing?.id ?? (get().documents[doc.id] ? `document-${Date.now()}-${nextId++}` : doc.id)
      // Never replace an already-open draft with a late read response.
      set(s => ({ documents: s.tabs.includes(id) ? s.documents : { ...s.documents, [id]: toSession({ ...doc, id }) },
        tabs: s.tabs.includes(id) ? s.tabs : [...s.tabs, id] }))
      if (request === opening) get().openDocument(id, line)
    } catch (error) { get().notify(appError(error).message) }
  },
  async chooseFile() {
    if (!platform.pickFile) { set({ overlay: 'open' }); return }
    try { const path = await platform.pickFile(); if (path) await get().openPath(path) }
    catch (error) { get().notify(appError(error).message) }
  },
  newDocument() {
    if (get().closingWindow || get().startup !== 'ready') return
    opening++
    const n = nextId++
    const id = `untitled-${Date.now()}-${n}`
    const doc = toSession({ id, name: `未命名-${n}.md`, path: null, content: '', sizeBytes: 0, forceCM6: false, modTime: 0 })
    set(s => ({ documents: { ...s.documents, [id]: doc }, tabs: [...s.tabs, id], activeId: id, overlay: null }))
  },
  applyReviewedDraft(id,content) {
    set(s => { const doc=s.documents[id];return {documents:{...s.documents,[id]:{...doc,content,revision:doc.revision+1,reloadVersion:doc.reloadVersion+1,...modeFor({...doc,content},doc.mode)}}} })
  },
  editDocument(id, content) {
    set(s => {
      const doc = s.documents[id]
      if (!doc || doc.content === content) return s
      return { documents: { ...s.documents, [id]: { ...doc, content, revision: doc.revision + 1, error: undefined,
        saveState: doc.saveState === 'saving' ? 'saving' : 'idle' } } }
    })
  },
  async saveDocument(id, saveAs = false, automatic = false) {
    const doc = get().documents[id]
    if (!doc || doc.saveState === 'saving') return false
    if (useAgent.getState().reviewing) { if (!automatic) get().notify('请等待当前建议审阅完成，再保存。'); return false }
    if(doc.agentGuard || (automatic && awaitingReview(doc.path))) {if(!automatic)get().notify('正在核对文档状态，请稍后保存。');return false}
    if (doc.assetPending) { if (!automatic) get().notify('图片正在导入，请稍后保存。'); return false }
    if (automatic && (!get().config?.autoSave || !doc.path || !isDirty(doc) || doc.saveState !== 'idle' || doc.readOnly || get().composing || get().closingWindow || get().closeRequest === id)) return false
    if (get().fileOperation && isInsideDirectory(doc.path, get().fileOperation!)) { get().notify('文件操作尚未完成，请稍后保存。'); return false }
    if (!saveAs && (doc.externalDeleted || doc.externalError || doc.externalChecking)) { get().notify('文件外部状态尚未确认，请重试读取或另存为。'); return false }
    if (doc.externalContent !== undefined && !saveAs) { get().notify('请先处理外部修改，再保存当前文档。'); return false }
    const snapshot = doc.content
    set(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], saveState: 'saving', error: undefined } } }))
    try {
      let target = doc
      if (desktop && (!doc.path || saveAs)) {
        const path = await platform.pickSaveFile!(doc.name)
        if (!path) { set(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], saveState: 'idle' } } })); return false }
        if (get().fileOperation && isInsideDirectory(path, get().fileOperation!)) throw new Error('目标位置正在进行文件操作，请稍后保存。')
        const duplicate = Object.values(get().documents).find(d => d.id !== id && d.path && pathKey(d.path) === pathKey(path) && get().tabs.includes(d.id))
        if (duplicate) throw new Error('目标文件已在另一个标签中打开，请先关闭该标签或选择其他名称。')
        let version = ''
        try { version = (await platform.openDocument!(path)).version ?? '' }
        catch (error) { if (appError(error).code !== 'NOT_FOUND') throw error }
        target = { ...doc, path, version }
      }
      const result = await platform.saveDocument({ ...target, content: snapshot }, saveAs)
      if (!result) { set(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], saveState: 'idle' } } })); return false }
      set(s => s.documents[id] ? ({ documents: { ...s.documents, [id]: { ...s.documents[id],
        ...result, ...modeFor({ content: s.documents[id].content, forceCM6: result.forceCM6 ?? s.documents[id].forceCM6 }, s.documents[id].mode),
        id, content: s.documents[id].content, savedContent: snapshot, saveState: 'idle', externalContent: undefined, externalVersion: undefined,
        externalDocument: undefined, externalDeleted: false, externalError: undefined, externalChecking: false } },
        recentPaths: result.path ? [result.path, ...s.recentPaths.filter(path => pathKey(path) !== pathKey(result.path!))].slice(0, 50) : s.recentPaths,
        treeRevision: s.treeRevision + (result.path && result.path !== doc.path ? 1 : 0),
        toast: automatic ? s.toast : desktop ? '已保存到磁盘。' : '已保留到预览内存；刷新页面会重置文档。' }) : s)
      return get().documents[id]?.content === snapshot
    } catch (error) {
      const failure = appError(error)
      let external: DocumentPayload | undefined
      if (failure.code === 'CONFLICT' && doc.path) {
        try { external = await platform.openDocument?.(doc.path) } catch { /* Keep the original error and draft. */ }
      }
      set(s => s.documents[id] ? ({ documents: { ...s.documents, [id]: { ...s.documents[id], saveState: 'error', error: failure.message,
        ...(external ? { externalContent: external.content, externalVersion: external.version, externalDocument: external } : {}) } } }) : s)
      return false
    }
  },
  requestCloseTabs(ids) {
    if (get().closingWindow || get().closeRequest) return
    const closeQueue = ids.filter(id => get().tabs.includes(id))
    set({ closeQueue })
    if (closeQueue[0]) get().requestClose(closeQueue[0])
  },
  requestClose(id) {
    const doc = get().documents[id]
    if (!doc) return
    if (doc.assetPending) { get().notify('图片正在导入，请稍后关闭文档。'); set({ closeQueue: [] }); return }
    if (isDirty(doc) || doc.saveState === 'saving') set({ closeRequest: id })
    else get().closeDocument(id)
  },
  closeDocument(id, discard = false) {
    const s = get()
    const doc = s.documents[id]
    if (doc && (doc.assetPending || doc.saveState === 'saving' || (!discard && isDirty(doc)))) return
    if (s.closingWindow) {
      const closeQueue = s.closeQueue.filter(next => next !== id)
      set({ closeQueue, closeRequest: closeQueue[0] ?? null })
      if (!closeQueue.length) void get().finishCloseWindow()
      return
    }
    const index = s.tabs.indexOf(id)
    const tabs = s.tabs.filter(tab => tab !== id)
    const documents = { ...s.documents }
    if (doc && !doc.path && !doc.modTime) delete documents[id]
    else if (doc && discard) documents[id] = { ...doc, content: doc.savedContent, externalContent: undefined, reloadVersion: doc.reloadVersion + 1, saveState: 'idle', error: undefined,
      ...modeFor({ content: doc.savedContent, forceCM6: doc.forceCM6 }, doc.mode) }
    const closeQueue = s.closeQueue.filter(next => next !== id)
    set({ tabs, documents, closeQueue, closeRequest: null, activeId: s.activeId === id ? tabs[Math.max(0, index - 1)] ?? null : s.activeId })
    if (closeQueue[0]) get().requestClose(closeQueue[0])
  },
  cancelClose() {
    if (get().updating) void platform.updates?.abortInstall().catch(error => get().notify(appError(error).message))
    set({ closeRequest: null, closingWindow: false, updating: false, closeQueue: [] })
  },
  async requestUpdate() {
    if (!platform.updates || get().closingWindow || get().preparingUpdate) return
    if (get().composing || get().fileOperation || useAgent.getState().reviewing || Object.values(get().documents).some(doc => doc.assetPending || doc.externalChecking || doc.agentGuard)) return get().notify('请等待当前输入或文件操作完成后再更新。')
    if (Object.values(get().documents).some(doc => doc.externalContent !== undefined || doc.externalError)) return get().notify('请先处理文档的外部修改冲突，再更新。')
    set({ preparingUpdate: true })
    try {
      await platform.updates.prepare()
      if (get().fileOperation || get().composing || useAgent.getState().reviewing || Object.values(get().documents).some(doc => doc.assetPending || doc.externalChecking || doc.agentGuard || doc.externalContent !== undefined || doc.externalError)) {
        await platform.updates.abortInstall(); return get().notify('编辑状态已变化，请稍后重试更新。')
      }
      set({ updating: true });get().requestCloseWindow()
    } catch (error) { get().notify(appError(error).message) }
    finally { set({ preparingUpdate: false }) }
  },
  requestCloseWindow() {
    if (!desktop || get().closingWindow) return
    if (get().fileOperation) return get().notify('文件操作尚未完成，请稍后关闭窗口。')
    if (Object.values(get().documents).some(doc => doc.assetPending)) return get().notify('图片正在导入，请稍后关闭窗口。')
    const s = get()
    const closeQueue = s.tabs.filter(id => isDirty(s.documents[id]) || s.documents[id].saveState === 'saving')
    set({ closingWindow: true, closeQueue, closeRequest: closeQueue[0] ?? null, overlay: null })
    if (!closeQueue.length) void get().finishCloseWindow()
  },
  async finishCloseWindow() {
    try {
      const before = get()
      await platform.saveSession?.(sessionSnapshot(before))
      if (before.updating) {
        const current = get()
        if (!current.updating || !current.closingWindow || current.fileOperation || current.composing || useAgent.getState().reviewing ||
          before.tabs.join('\n') !== current.tabs.join('\n') || before.activeId !== current.activeId ||
          current.tabs.some(id => {
            const doc = current.documents[id]
            return doc.content !== before.documents[id]?.content || doc.path !== before.documents[id]?.path ||
              doc.assetPending || doc.externalChecking || doc.agentGuard || doc.externalContent !== undefined || doc.externalError || doc.saveState === 'saving'
          })) throw new Error('编辑状态已变化，请确认文档后重试更新。')
        await platform.updates!.install()
      } else await platform.close?.()
    } catch (error) {
      if (get().updating) await platform.updates?.abortInstall().catch(() => {})
      set({ closingWindow: false, updating: false, closeQueue: [], closeRequest: null }); get().notify(`窗口未关闭：${appError(error).message}`)
    }
  },
  toggleMode() {
    const { activeId, documents } = get()
    if (!activeId) return
    const doc = documents[activeId]
    if (doc.forceCM6) return get().notify('文件较大，当前使用源码模式。')
    const next = modeFor(doc, doc.mode === 'source' ? 'wysiwyg' : 'source')
    set({ documents: { ...documents, [activeId]: { ...doc, ...next } } })
  },
  syncRoots(paths) {
    set(s => ({ directories: paths.map(path => s.directories.find(d => pathKey(d.path) === pathKey(path)) ??
      { id: pathKey(path), path, name: path.split(/[\\/]/).at(-1) || path, collapsed: false }),
      config: s.config ? { ...s.config, roots: paths } : null, treeRevision: s.treeRevision + 1 }))
  },
  toggleFolder(path) { set(s => ({ expandedDirs: s.expandedDirs.includes(path) ? s.expandedDirs.filter(p => p !== path) : [...s.expandedDirs, path] })) },
  async createEntry(parent, name, isDir) {
    if (!platform.createEntry) throw new Error('此功能仅在桌面版可用。')
    if (get().fileOperation) throw new Error('请等待当前文件操作完成。')
    set({ fileOperation: parent })
    let result: TreeEntry
    try { result = await platform.createEntry(parent, name, isDir) }
    finally { set({ fileOperation: null }) }
    set(s => ({ treeRevision: s.treeRevision + 1, expandedDirs: [...new Set([...s.expandedDirs, parent])] }))
    if (!isDir) await get().openPath(result.path)
    return result
  },
  async renameEntry(path, name) {
    if (!platform.renameEntry) return
    if (get().fileOperation || Object.values(get().documents).some(d => isInsideDirectory(d.path, path) && (d.saveState === 'saving' || d.assetPending))) throw new Error('请等待当前保存或文件操作完成。')
    set({ fileOperation: path })
    try {
      const result = await platform.renameEntry(path, name)
      const remap = (value: string) => isInsideDirectory(value, path) ? result.path + value.slice(path.length) : value
      set(s => ({ documents: Object.fromEntries(Object.entries(s.documents).map(([id, doc]) => {
        if (!isInsideDirectory(doc.path, path)) return [id, doc]
        const renamed = remap(doc.path!)
        return [id, { ...doc, path: renamed, name: renamed.split(/[\\/]/).at(-1)!, externalChecking: false }]
      })), expandedDirs: s.expandedDirs.map(remap), recentPaths: s.recentPaths.map(remap), treeRevision: s.treeRevision + 1 }))
    } finally { set({ fileOperation: null }) }
  },
  async trashEntry(path) {
    if (!platform.trashEntry) return
    const affected = get().tabs.filter(id => isInsideDirectory(get().documents[id].path, path))
    if (get().fileOperation || affected.some(id => isDirty(get().documents[id]) || get().documents[id].saveState === 'saving' || get().documents[id].assetPending)) throw new Error('请先保存或关闭此位置的未保存文档，再移入回收站。')
    set({ fileOperation: path })
    try {
      await platform.trashEntry(path)
      set(s => {
        // A user may keep typing while Shell is processing. Retain those drafts as untitled.
        const documents = { ...s.documents }
        for (const id of affected) if (documents[id] && isDirty(documents[id])) documents[id] = { ...documents[id], path: null, modTime: 0, version: undefined }
        const closed = affected.filter(id => documents[id]?.path !== null)
        const tabs = s.tabs.filter(id => !closed.includes(id))
        for (const [id, doc] of Object.entries(documents)) if (isInsideDirectory(doc.path, path)) delete documents[id]
        return { documents, tabs, recentPaths: s.recentPaths.filter(p => !isInsideDirectory(p, path)), activeId: tabs.includes(s.activeId!) ? s.activeId : tabs.at(-1) ?? null,
          expandedDirs: s.expandedDirs.filter(p => !isInsideDirectory(p, path)), treeRevision: s.treeRevision + 1 }
      })
    } finally { set({ fileOperation: null }) }
  },
  revealEntry(path) { void platform.revealEntry?.(path).catch(error => get().notify(appError(error).message)) },
  toggleDirectory: id => set(s => ({ directories: s.directories.map(d => d.id === id ? { ...d, collapsed: !d.collapsed } : d) })),
  async removeDirectory(id) {
    if (desktop) {
      const directory = get().directories.find(d => d.id === id)
      if (directory) try { get().syncRoots(await platform.removeRoot!(directory.path)) } catch (error) { get().notify(appError(error).message) }
      return
    }
    set(s => ({ directories: s.directories.filter(d => d.id !== id), toast: '已解除目录固定，文档仍保留在原处。' }))
  },
  async mountDirectory() {
    if (desktop) {
      try { const path = await platform.pickFolder!(); if (path) get().syncRoots(await platform.addRoot!(path)) }
      catch (error) { get().notify(appError(error).message) }
      return
    }
    if (get().directories.some(d => d.id === 'reading')) return get().notify('预览目录“阅读摘录”已添加。')
    set(s => ({ directories: [...s.directories, { id: 'reading', name: '阅读摘录', path: 'E:\\Reading', collapsed: false }], toast: '已添加预览目录；桌面版将使用系统目录选择器。' }))
  },
  async pinDocument(id) {
    if (desktop) {
      const path = get().documents[id]?.path
      if (path) try { get().syncRoots(await platform.pinFileDir!(path)); set(showFileTree()) } catch (error) { get().notify(appError(error).message) }
      return
    }
    const doc = get().documents[id]
    if (!doc?.path || get().directories.some(d => isInsideDirectory(doc.path, d.path))) return
    const path = doc.path.slice(0, doc.path.lastIndexOf('\\'))
    set(s => ({ directories: [...s.directories, { id: `dir-${Date.now()}`, path, name: path.split('\\').pop() || path, collapsed: false }], ...showFileTree() }))
  },
  setFindOpen: findOpen => set({ findOpen }),
  resolveConflict(id, reload) {
    set(s => {
      const doc = s.documents[id]
      if (!doc || doc.externalContent === undefined) return s
      const forceCM6 = doc.externalDocument?.forceCM6 ?? doc.forceCM6
      const editor = reload ? { forceCM6, ...modeFor({ content: doc.externalContent, forceCM6 }, doc.mode) } : {}
      return { documents: { ...s.documents, [id]: { ...doc,
        ...(doc.externalDocument ? { newline: doc.externalDocument.newline, bom: doc.externalDocument.bom, readOnly: doc.externalDocument.readOnly,
          modTime: doc.externalDocument.modTime, sizeBytes: doc.externalDocument.sizeBytes } : {}),
        content: reload ? doc.externalContent : doc.content,
        savedContent: doc.externalContent, version: doc.externalVersion ?? doc.version, externalContent: undefined, externalVersion: undefined,
        externalDocument: undefined, externalDeleted: false, externalError: undefined, externalChecking: false,
        ...editor,
        error: undefined, saveState: 'idle', reloadVersion: reload ? doc.reloadVersion + 1 : doc.reloadVersion,
      } } }
    })
  },
  loadScene(scene) {
    if (desktop) return
    const documents = initialDocuments()
    let activeId: string | null = 'arch'
    let tabs = ['arch', 'release', 'detached', 'log']
    if (scene === 'empty') { tabs = []; activeId = null }
    if (scene === 'detached') activeId = 'detached'
    if (scene === 'large') activeId = 'log'
    if (scene === 'conflict') {
      documents.arch.content += '\n这是尚未保存的本地编辑。\n'
      documents.arch.externalContent = documents.arch.savedContent + '\n这是来自外部的更新。\n'
    }
    if (scene === 'save-error') {
      documents.arch.content += '\n这段编辑正在等待保存。\n'
      documents.arch.saveState = 'error'
      documents.arch.error = '预览：磁盘写入失败。你的编辑仍在当前标签中，可以重试。'
    }
    set({ documents, tabs, activeId, directories: scene === 'empty' ? [] : structuredClone(mountedDirs), overlay: null, closeRequest: null, closingWindow: false, closeQueue: [], pendingLine: null, findOpen: false })
  },
}))
