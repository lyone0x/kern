import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DocumentPayload, ExternalChange } from '../platform/contract'

const native = vi.hoisted(() => ({
  updates: { prepare: vi.fn(), abortInstall: vi.fn(), install: vi.fn() },
  kind: 'wails', loadState: vi.fn(), openDocument: vi.fn(), pickSaveFile: vi.fn(), saveDocument: vi.fn(),
  saveSession: vi.fn(), close: vi.fn(), renameEntry: vi.fn(), trashEntry: vi.fn(), saveImageAsset: vi.fn(),
  trackOpenPaths: vi.fn(), onExternalChange: vi.fn(), onTreeChange: vi.fn(), onWatchError: vi.fn(),
  onOpenFiles: vi.fn(), nextOpenFiles: vi.fn(), setShowHidden: vi.fn(),
}))
vi.mock('../platform', () => ({ platform: native }))
import { isDirty, sessionSnapshot, useAppStore } from './store'
import { startDocumentSync } from './documentSync'
import { startDesktopOpens } from './desktopOpens'
import { importImages } from '../editor/imageImport'
const state = () => useAppStore.getState()
const path = 'C:\\Notes\\saved.md'
const disk: DocumentPayload = { id: 'c:/notes/saved.md', path, name: 'saved.md', content: 'On disk', sizeBytes: 7, modTime: 1, forceCM6: false, version: 'sha256:initial' }

beforeEach(async () => {
  vi.resetAllMocks()
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  native.loadState.mockResolvedValue({ config: { theme: 'light', width: 'standard', roots: [], autoSave: true, autoSaveDelay: 1500 },
    session: { tabs: [], activePath: '', collapsedRoots: [], leftOpen: true, rightOpen: true }, initialPaths: [] })
  native.saveSession.mockResolvedValue(undefined)
  native.close.mockResolvedValue(undefined)
  native.updates.prepare.mockResolvedValue(undefined); native.updates.abortInstall.mockResolvedValue(undefined); native.updates.install.mockResolvedValue(undefined)
  native.pickSaveFile.mockResolvedValue(path)
  native.openDocument.mockResolvedValue(disk)
  native.saveDocument.mockImplementation(async (doc: DocumentPayload) => ({ ...disk, content: doc.content, version: 'sha256:saved' }))
  useAppStore.setState({ startup: 'loading', fileOperation: null, composing: false, watchError: null, expandedDirs: [], documents: {}, tabs: [], activeId: null, closeRequest: null, closingWindow: false, updating: false, preparingUpdate: false, closeQueue: [], toast: null })
  await state().initialize()
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('native document sessions', () => {
  it('cancels update without closing or dropping drafts and refuses installation after session save failure', async () => {
    await state().openPath(path); const id=state().activeId!; state().editDocument(id,'unsaved update draft')
    await state().requestUpdate()
    expect(state().closeRequest).toBe(id); expect(native.updates.install).not.toHaveBeenCalled()
    state().cancelClose(); expect(native.updates.abortInstall).toHaveBeenCalled()
    expect(state().documents[id].content).toBe('unsaved update draft');expect(state().closingWindow).toBe(false)
    await state().requestUpdate();native.saveSession.mockRejectedValue(new Error('read-only settings'))
    state().closeDocument(id,true)
    await vi.waitFor(()=>expect(state().closingWindow).toBe(false))
    expect(native.updates.install).not.toHaveBeenCalled();expect(native.close).not.toHaveBeenCalled()
    expect(state().documents[id].content).toBe('unsaved update draft')
  })
  it('saves before update and blocks conflicting or asynchronous file work', async () => {
    await state().openPath(path);const id=state().activeId!;state().editDocument(id,'saved before update')
    useAppStore.setState({fileOperation:path});await state().requestUpdate();expect(native.updates.prepare).not.toHaveBeenCalled()
    useAppStore.setState({fileOperation:null});await state().requestUpdate()
    native.saveDocument.mockRejectedValueOnce(new Error('read-only document'));expect(await state().saveDocument(id)).toBe(false)
    expect(native.updates.install).not.toHaveBeenCalled();expect(state().closeRequest).toBe(id)
    expect(await state().saveDocument(id)).toBe(true);state().closeDocument(id)
    await vi.waitFor(()=>expect(native.updates.install).toHaveBeenCalledTimes(1))
    expect(native.saveSession).toHaveBeenCalled();expect(native.close).not.toHaveBeenCalled()
  })
  it('aborts update when new input or a file conflict arrives while the session is saving', async () => {
    await state().openPath(path)
    const id = state().activeId!
    for (const change of ['input', 'conflict'] as const) {
      let finish!: () => void
      native.saveSession.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
      await state().requestUpdate()
      if (state().closeRequest) state().closeDocument(id, true)
      await vi.waitFor(() => expect(finish).toBeDefined())
      if (change === 'input') state().editDocument(id, 'late input must survive')
      else useAppStore.setState(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], externalContent: 'outside change' } } }))
      finish()
      await vi.waitFor(() => expect(state().closingWindow).toBe(false))
      expect(native.updates.install).not.toHaveBeenCalled()
      expect(state().documents[id].content).toBe('late input must survive')
      expect(native.updates.abortInstall).toHaveBeenCalled()
    }
  })
  it('publishes visibility only after persistence and preserves drafts on failure', async () => {
    await state().openPath(path)
    state().editDocument(state().activeId!, 'private draft')
    let finish!: () => void
    native.setShowHidden.mockImplementation(() => new Promise<void>(resolve => { finish = resolve }))
    const changing = state().setShowHidden(true)
    expect(state().visibilityChanging).toBe(true)
    expect(state().config?.showHidden).toBeFalsy()
    await state().setShowHidden(false)
    finish(); await changing
    expect(state().config?.showHidden).toBe(true)
    expect(state().visibilityChanging).toBe(false)
    native.setShowHidden.mockRejectedValue({ message: 'Settings are read-only' })
    await state().setShowHidden(false)
    expect(state().config?.showHidden).toBe(true)
    expect(state().visibilityChanging).toBe(false)
    expect(state().documents[state().activeId!].content).toBe('private draft')
    expect(state().toast).toBe('Settings are read-only')
  })
  it('switches a growing saved document to source without dropping newer input', async () => {
    await state().openPath(path)
    const id = state().activeId!
    state().editDocument(id, 'new large draft')
    let finish!: (value: DocumentPayload) => void
    native.saveDocument.mockImplementation(() => new Promise<DocumentPayload>(resolve => { finish = resolve }))
    const saving = state().saveDocument(id)
    state().editDocument(id, 'new large draft plus newer input')
    finish({ ...disk, content: 'new large draft', forceCM6: true, sizeBytes: 600000 })
    await saving
    const doc = state().documents[id]
    expect(doc.forceCM6).toBe(true)
    expect(doc.mode).toBe('source')
    expect(doc.content).toBe('new large draft plus newer input')
    expect(doc.savedContent).toBe('new large draft')
    expect(isDirty(doc)).toBe(true)
  })
  it('activates the explicitly launched path even when it was already in the restored tabs', async () => {
    const other = { ...disk, id: 'other', path: 'C:\\Notes\\other.md', name: 'other.md' }
    native.loadState.mockResolvedValue({ config: { theme: 'light', roots: [] }, session: {
      tabs: [path, other.path], activePath: other.path, collapsedRoots: [] }, initialPaths: [path] })
    native.openDocument.mockImplementation(async (p: string) => p === path ? disk : other)
    useAppStore.setState({ startup: 'loading' }); await state().initialize()
    expect(state().tabs).toEqual([disk.id, other.id]); expect(state().activeId).toBe(disk.id)
  })
  it('restores each path once with bounded overlapping reads and retains tab order on late replies', async () => {
    const paths = Array.from({length:9}, (_,i)=>`C:\\Notes\\${i}.md`)
    native.loadState.mockResolvedValue({config:{theme:'light',roots:[]},session:{tabs:paths,activePath:paths[8],collapsedRoots:[]},initialPaths:[paths[1]]})
    let inFlight=0,peak=0
    native.openDocument.mockImplementation(async (p: string) => {
      peak=Math.max(peak,++inFlight); await new Promise(r=>setTimeout(r, p===paths[0]?15:1)); inFlight--
      return {...disk,path:p,id:p}
    })
    useAppStore.setState({startup:'loading'}); await state().initialize()
    expect(peak).toBeGreaterThan(1); expect(peak).toBeLessThanOrEqual(4)
    expect(native.openDocument).toHaveBeenCalledTimes(9); expect(state().tabs).toEqual(paths); expect(state().activeId).toBe(paths[1])
  })
  it('delivers launches during restore and during another open without dropping or reordering tabs', async () => {
    const other = { ...disk, id: 'second', path: 'C:\\Detached\\two.md', name: 'two.md' }
    const queued = [{ id: 1, paths: [path] }]
    let wake!: () => void
    native.onOpenFiles.mockImplementation(async listener => { wake = listener; return () => {} })
    native.nextOpenFiles.mockImplementation(async ack => {
      if (queued[0]?.id === ack) queued.shift()
      return queued[0] ?? { id: 0, paths: [] }
    })
    let finishFirst!: (v: DocumentPayload) => void
    const first = new Promise<DocumentPayload>(r => { finishFirst = r })
    native.openDocument.mockImplementation(async p => p === path ? first : other)
    useAppStore.setState({ startup: 'loading' }); const stop = startDesktopOpens()
    try {
      await vi.waitFor(() => expect(native.nextOpenFiles).toHaveBeenCalled())
      expect(state().tabs).toEqual([]); expect(queued).toHaveLength(1)
      useAppStore.setState({ startup: 'ready' })
      await vi.waitFor(() => expect(native.openDocument).toHaveBeenCalledWith(path))
      queued.push({ id: 2, paths: [other.path] }); wake(); finishFirst(disk)
      await vi.waitFor(() => expect(queued).toEqual([]))
      expect(state().tabs).toEqual([disk.id, other.id]); expect(state().activeId).toBe(other.id)
    } finally { stop() }
  })
  it('restores pane sizes and font size, clamps resizing and keeps layout out of document content', async () => {
    native.loadState.mockResolvedValue({ config: { theme: 'light', width: 'wide', fontSize: 17, roots: [], autoSave: false },
      session: { tabs: [path], activePath: path, collapsedRoots: [], leftOpen: true, rightOpen: true, leftWidth: 310, rightWidth: 245 }, initialPaths: [] })
    useAppStore.setState({ startup: 'loading' }); await state().initialize()
    expect(state().fontSize).toBe(17)
    expect(sessionSnapshot(state())).toMatchObject({ leftWidth: 310, rightWidth: 245 })
    state().setPaneWidth('left', 999); state().setPaneWidth('right', 60); state().setFontSize(18)
    expect(sessionSnapshot(state())).toMatchObject({ leftWidth: 360, rightWidth: 160 })
    expect(state().config?.fontSize).toBe(18)
    expect(isDirty(state().documents[state().activeId!])).toBe(false)
  })
  it('restores at most one overlay pane in a narrow workspace without losing its saved widths', async () => {
    vi.stubGlobal('window', { innerWidth: 800 })
    native.loadState.mockResolvedValue({ config: { theme: 'light', width: 'standard', roots: [] },
      session: { tabs: [], activePath: '', collapsedRoots: [], leftOpen: true, rightOpen: true, leftWidth: 280, rightWidth: 248 }, initialPaths: [] })
    useAppStore.setState({ startup: 'loading' }); await state().initialize()
    expect(sessionSnapshot(state())).toMatchObject({ leftOpen: true, rightOpen: false, leftWidth: 280, rightWidth: 248 })
    state().togglePane('right')
    expect(sessionSnapshot(state())).toMatchObject({ leftOpen: false, rightOpen: true })
  })
  it('allows metadata documents in preview on open, mode changes, external reload and conflict resolution', async () => {
    const meta = '---\ntitle: 标题\ntags: [one, two]\n---\n\n# 正文\n'
    native.openDocument.mockResolvedValue({ ...disk, content: meta })
    await state().openPath(path)
    const id = state().activeId!
    expect(state().documents[id]).toMatchObject({ mode: 'wysiwyg', content: meta })
    state().toggleMode(); expect(state().documents[id].mode).toBe('source')
    state().toggleMode(); expect(state().documents[id].mode).toBe('wysiwyg')
    native.openDocument.mockResolvedValue({ ...disk, content: meta + 'Reloaded\n', version: 'sha256:meta' })
    await state().refreshDocument(id)
    expect(state().documents[id]).toMatchObject({ mode: 'wysiwyg', content: meta + 'Reloaded\n' })
    useAppStore.setState(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], content: 'Draft', externalContent: meta, externalVersion: 'sha256:meta2' } } }))
    state().resolveConflict(id, true)
    expect(state().documents[id]).toMatchObject({ mode: 'wysiwyg', content: meta })
    useAppStore.setState(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], forceCM6: true, mode: 'source' } } }))
    state().toggleMode()
    expect(state().documents[id].mode).toBe('source')
  })
  it('finishes an image in the original draft after switching tabs, preserving later typing', async () => {
    await state().openPath(path)
    const id = state().activeId!
    let finish!: (path: string) => void
    native.saveImageAsset.mockImplementation(() => new Promise<string>(resolve => { finish = resolve }))
    const upload = importImages(id, [new File(['pixels'], 'image.png', { type: 'image/png' })])
    expect(state().documents[id].assetPending).toBe(true)
    expect(await state().saveDocument(id)).toBe(false)
    expect(native.saveDocument).not.toHaveBeenCalled()
    state().requestClose(id)
    expect(state().tabs).toContain(id)
    state().requestCloseWindow()
    expect(state().closingWindow).toBe(false)
    await expect(state().renameEntry(path, 'renamed.md')).rejects.toThrow()
    state().newDocument()
    const other = state().activeId!
    state().editDocument(other, 'Other draft')
    state().editDocument(id, state().documents[id].content + '\nTyped later')
    finish('./.assets/image.png'); await upload
    expect(state().activeId).toBe(other)
    expect(state().documents[other].content).toBe('Other draft')
    expect(state().documents[id].content).toContain('![图片](./.assets/image.png)')
    expect(state().documents[id].content).toContain('Typed later')
    expect(state().documents[id].content).not.toContain('kern-import-')
    expect(state().documents[id].assetPending).toBe(false)
  })
  it('cancels importing when the untitled save dialog is cancelled', async () => {
    state().newDocument()
    const id = state().activeId!
    state().editDocument(id, 'Keep draft')
    native.pickSaveFile.mockResolvedValue('')
    await importImages(id, [new File(['pixels'], 'image.png')])
    expect(native.saveImageAsset).not.toHaveBeenCalled()
    expect(state().documents[id].content).toBe('Keep draft')
    expect(state().documents[id].path).toBeNull()
  })
  it('removes a failed image placeholder while keeping text entered during upload', async () => {
    await state().openPath(path)
    const id = state().activeId!
    let reject!: (error: unknown) => void
    native.saveImageAsset.mockImplementation(() => new Promise<string>((_, fail) => { reject = fail }))
    const upload = importImages(id, [new File(['pixels'], 'image.png')])
    state().editDocument(id, state().documents[id].content + '\nStill here')
    reject({ code: 'PERMISSION_DENIED', message: 'Cannot write assets' }); await upload
    expect(state().documents[id].assetError).toContain('Cannot write assets')
    expect(state().documents[id].content).toContain('Still here')
    expect(state().documents[id].content).not.toContain('kern-import-')
    expect(state().documents[id].assetPending).toBe(false)
  })
  it('reloads clean external changes but preserves drafts typed during a delayed read', async () => {
    await state().openPath(path)
    const id = state().activeId!
    native.openDocument.mockResolvedValue({ ...disk, content: 'External update', version: 'sha256:external' })
    await state().refreshDocument(id)
    expect(state().documents[id].content).toBe('External update')
    expect(isDirty(state().documents[id])).toBe(false)
    let resolve!: (doc: DocumentPayload) => void
    native.openDocument.mockImplementation(() => new Promise<DocumentPayload>(r => { resolve = r }))
    const refresh = state().refreshDocument(id)
    state().editDocument(id, 'Typed while reading')
    resolve({ ...disk, content: 'Second external update', version: 'sha256:second', newline: 'CRLF', bom: true })
    await refresh
    expect(state().documents[id].content).toBe('Typed while reading')
    expect(state().documents[id].externalContent).toBe('Second external update')
    expect(await state().saveDocument(id)).toBe(false)
    state().resolveConflict(id, false)
    expect(state().documents[id].version).toBe('sha256:second')
    expect(state().documents[id].bom).toBe(true)
    expect(state().documents[id].newline).toBe('CRLF')
    expect(state().documents[id].content).toBe('Typed while reading')
  })
  it('keeps deleted text recoverable and never recreates it through normal save', async () => {
    await state().openPath(path)
    const id = state().activeId!
    native.openDocument.mockRejectedValue({ code: 'NOT_FOUND', message: 'Deleted' })
    await state().refreshDocument(id)
    expect(state().documents[id].content).toBe(disk.content)
    expect(state().documents[id].externalDeleted).toBe(true)
    expect(await state().saveDocument(id)).toBe(false)
    expect(native.saveDocument).not.toHaveBeenCalled()
    state().requestClose(id)
    expect(state().closeRequest).toBe(id)
  })
  it('debounces autosave, pauses for composition and conflict, and retains later typing', async () => {
    vi.useFakeTimers()
    await state().openPath(path)
    const id = state().activeId!
    let external!: (change: ExternalChange) => void
    native.onExternalChange.mockImplementation(async handler => { external = handler; return () => {} })
    native.trackOpenPaths.mockResolvedValue(undefined)
    const stop = startDocumentSync()
    try {
      await vi.advanceTimersByTimeAsync(0)
      state().editDocument(id, 'First')
      await vi.advanceTimersByTimeAsync(1000)
      state().editDocument(id, 'Second')
      await vi.advanceTimersByTimeAsync(1499)
      expect(native.saveDocument).not.toHaveBeenCalled()
      useAppStore.setState({ composing: true })
      await vi.advanceTimersByTimeAsync(2000)
      expect(native.saveDocument).not.toHaveBeenCalled()
      useAppStore.setState({ composing: false })
      await vi.advanceTimersByTimeAsync(1500)
      expect(native.saveDocument).toHaveBeenCalledTimes(1)
      expect(isDirty(state().documents[id])).toBe(false)
      state().editDocument(id, 'Local draft')
      native.openDocument.mockResolvedValue({ ...disk, content: 'External draft', version: 'sha256:outside' })
      external({ path, deleted: false, newVersion: 'sha256:outside' })
      await vi.advanceTimersByTimeAsync(2000)
      expect(native.saveDocument).toHaveBeenCalledTimes(1)
      expect(state().documents[id].content).toBe('Local draft')
      expect(state().documents[id].externalContent).toBe('External draft')
      state().resolveConflict(id, false)
      let finish!: (doc: DocumentPayload) => void
      native.saveDocument.mockImplementation(() => new Promise<DocumentPayload>(resolve => { finish = resolve }))
      await vi.advanceTimersByTimeAsync(1500)
      state().editDocument(id, 'Typing during save')
      finish({ ...disk, content: 'Local draft', version: 'sha256:new' })
      await vi.advanceTimersByTimeAsync(0)
      expect(isDirty(state().documents[id])).toBe(true)
      state().setAutoSave(false)
      await vi.advanceTimersByTimeAsync(3000)
      expect(native.saveDocument).toHaveBeenCalledTimes(2)
    } finally { stop() }
  })
  it('renames an open dirty document without losing its draft or reusing its id for the old path', async () => {
    await state().openPath(path)
    const id = state().activeId!
    state().editDocument(id, 'Preserved draft')
    native.renameEntry.mockResolvedValue({ path: 'C:\\Notes\\renamed.md', name: 'renamed.md', isDir: false })
    await state().renameEntry(path, 'renamed.md')
    expect(state().documents[id].path).toBe('C:\\Notes\\renamed.md')
    expect(state().documents[id].content).toBe('Preserved draft')
    await state().openPath(path)
    expect(state().tabs).toHaveLength(2)
    expect(state().documents[id].content).toBe('Preserved draft')
  })
  it('refuses to trash a dirty file and preserves typing arriving during a trash operation', async () => {
    await state().openPath(path)
    const id = state().activeId!
    state().editDocument(id, 'Unsaved')
    await expect(state().trashEntry(path)).rejects.toThrow('未保存')
    expect(native.trashEntry).not.toHaveBeenCalled()
    useAppStore.setState(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], savedContent: 'Unsaved' } } }))
    let finish!: () => void
    native.trashEntry.mockImplementation(() => new Promise<void>(resolve => { finish = resolve }))
    const deleting = state().trashEntry(path)
    state().editDocument(id, 'Typed during deletion')
    finish(); await deleting
    expect(state().documents[id].path).toBeNull()
    expect(state().documents[id].content).toBe('Typed during deletion')
    expect(state().tabs).toContain(id)
    expect(isDirty(state().documents[id])).toBe(true)
  })
  it('ignores an in-flight read after its file has been moved to the recycle bin', async () => {
    let resolve!: (doc: DocumentPayload) => void
    native.openDocument.mockImplementation(() => new Promise<DocumentPayload>(r => { resolve = r }))
    const opening = state().openPath(path)
    native.trashEntry.mockResolvedValue(undefined)
    await state().trashEntry(path)
    resolve(disk)
    await opening
    expect(state().tabs).toEqual([])
    expect(state().documents).toEqual({})
  })
  it('stops a batch close on cancellation and retains the remaining dirty documents', async () => {
    await state().openPath(path)
    const clean = state().activeId!
    state().newDocument(); const dirty = state().activeId!
    state().editDocument(dirty, 'Keep this')
    state().newDocument(); const last = state().activeId!
    state().requestCloseTabs([clean, dirty, last])
    expect(state().closeRequest).toBe(dirty)
    state().cancelClose()
    expect(state().tabs).toEqual([dirty, last])
    expect(state().documents[dirty].content).toBe('Keep this')
  })
  it('reopens a saved untitled path in the same tab without replacing newer draft content', async () => {
    state().newDocument()
    const id = state().activeId!
    state().editDocument(id, 'Saved text')
    expect(await state().saveDocument(id)).toBe(true)
    state().editDocument(id, 'Keep this later draft')
    await state().openPath(path)
    expect(state().tabs).toEqual([id])
    expect(state().activeId).toBe(id)
    expect(state().documents[id].content).toBe('Keep this later draft')
    expect(isDirty(state().documents[id])).toBe(true)
  })
  it('retains the original file and content when save-as is cancelled', async () => {
    await state().openPath(path)
    const id = state().activeId!
    state().editDocument(id, 'Unsaved')
    native.pickSaveFile.mockResolvedValue('')
    expect(await state().saveDocument(id, true)).toBe(false)
    expect(state().documents[id].path).toBe(path)
    expect(state().documents[id].content).toBe('Unsaved')
    expect(state().documents[id].saveState).toBe('idle')
  })
  it('retains every draft if window closing is cancelled after discarding an earlier choice', () => {
    state().newDocument()
    const first = state().activeId!
    state().editDocument(first, 'First draft')
    state().newDocument()
    const second = state().activeId!
    state().editDocument(second, 'Second draft')
    state().requestCloseWindow()
    state().closeDocument(first, true)
    expect(state().closeRequest).toBe(second)
    state().cancelClose()
    expect(state().documents[first].content).toBe('First draft')
    expect(state().documents[second].content).toBe('Second draft')
    expect(state().tabs).toEqual([first, second])
  })
  it('keeps a window open when session persistence fails', async () => {
    await state().openPath(path)
    native.saveSession.mockRejectedValue(new Error('Read only data directory'))
    await state().finishCloseWindow()
    expect(native.close).not.toHaveBeenCalled()
    expect(state().tabs).toHaveLength(1)
    expect(state().toast).toContain('Read only data directory')
  })
  it('reactivates an open draft even if its disk file has been moved', async () => {
    await state().openPath(path); const id = state().activeId!
    state().editDocument(id, 'Keep the draft'); state().newDocument()
    native.openDocument.mockRejectedValue(new Error('File moved'))
    await state().openPath(path)
    expect(state().activeId).toBe(id); expect(state().documents[id].content).toBe('Keep the draft')
    expect(state().tabs).toHaveLength(2)
  })
  it('does not replace a dirty tab with a delayed duplicate open response', async () => {
    await state().openPath(path)
    const id = state().activeId!
    let resolve!: (doc: DocumentPayload) => void
    native.openDocument.mockImplementation(() => new Promise<DocumentPayload>(r => { resolve = r }))
    // A different spelling (e.g. a directory junction) is only identified as
    // this tab when the host returns its canonical path.
    const opening = state().openPath('C:\\LinkedNotes\\saved.md')
    state().editDocument(id, 'Typed while opening')
    resolve(disk)
    await opening
    expect(state().documents[id].content).toBe('Typed while opening')
    expect(state().tabs).toEqual([id])
  })
})
