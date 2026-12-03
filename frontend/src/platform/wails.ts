import type { Document } from '../../bindings/github.com/lyone0x/kern/internal/document/models'
import type { AppConfig, DocumentPayload, ExternalChange, Platform, SavedSession, SearchMatch, StartupState, TreeChange } from './contract'

const search = () => import('../../bindings/github.com/lyone0x/kern/internal/service/searchservice')
let searchRequest = 0
const workspace = () => import('../../bindings/github.com/lyone0x/kern/internal/service/workspaceservice')
const services = () => Promise.all([
  import('../../bindings/github.com/lyone0x/kern/internal/service/documentservice'),
  import('../../bindings/github.com/lyone0x/kern/internal/service/configservice'),
  import('../../bindings/github.com/lyone0x/kern/cmd/kern/windowservice'),
])
const payload = (doc: Document): DocumentPayload => ({ ...doc, newline: doc.newline === 'CRLF' ? 'CRLF' : 'LF', forceCM6: doc.largeFile })

import { desktopAgent } from './wailsAgent'
import { desktopUpdate } from './wailsUpdate'
import { desktopMCP } from './wailsMcp'

export class WailsPlatform implements Platform {
  readonly agent = desktopAgent
  readonly updates = desktopUpdate
  readonly mcp = desktopMCP
  readonly kind = 'wails' as const
  private persistence: Promise<void> = Promise.resolve()

  async loadState(): Promise<StartupState> {
    const [, configService, windowService] = await services()
    const [config, session, app] = await Promise.all([configService.LoadConfig(), configService.LoadSession(), windowService.GetAppInfo()])
    return { config: config as AppConfig, session: { ...session, tabs: session.tabs ?? [], collapsedRoots: session.collapsedRoots ?? [] }, initialPaths: app.initialPaths ?? [] }
  }
  async openDocument(path: string) { return payload(await (await services())[0].Open(path)) }
  async saveImageAsset(path: string, image: File, signal?: AbortSignal) {
    const response = await fetch(`/__kern_asset__?${new URLSearchParams({ doc: path, name: image.name })}`, {
      method: 'POST', headers: { 'X-Kern-Upload': 'image', 'Content-Type': image.type || 'application/octet-stream' }, body: image, signal,
    })
    const result = await response.json() as { relativePath?: string; code?: string; message?: string }
    if (!response.ok || !result.relativePath) throw result
    return result.relativePath
  }
  async resolveImagePath(path: string, reference: string, signal?: AbortSignal) {
    const documents = (await services())[0]
    signal?.throwIfAborted()
    const call = documents.ResolveImagePath(path, reference)
    const cancel = () => { void call.cancel().catch(() => {}) }
    signal?.addEventListener('abort', cancel, { once: true })
    try { const result = await call; signal?.throwIfAborted(); return result }
    finally { signal?.removeEventListener('abort', cancel) }
  }
  async pickFile() { return (await services())[2].PickFile() }
  async pickFolder() { return (await services())[2].PickFolder() }
  async getWorkspaces() { return (await workspace()).GetWorkspaces() }
  async addRoot(path: string) { return (await workspace()).AddRoot(path) }
  async removeRoot(path: string) { return (await workspace()).RemoveRoot(path) }
  async pinFileDir(path: string) { return (await workspace()).PinFileDir(path) }
  async listDir(path: string) { return (await workspace()).ListDir(path) }
  setShowHidden(show: boolean) { return this.persist(async () => { await (await workspace()).SetShowHidden(show) }) }
  async createEntry(parent: string, name: string, isDir: boolean) { return (await workspace()).CreateEntry(parent, name, isDir) }
  async renameEntry(path: string, name: string) { return (await workspace()).RenameEntry(path, name) }
  async trashEntry(path: string) { return (await workspace()).TrashEntry(path) }
  async revealEntry(path: string) { return (await workspace()).RevealInExplorer(path) }
  async pickSaveFile(name: string) { return (await services())[2].PickSaveFile(name) }
  async saveDocument(doc: DocumentPayload, saveAs = false) {
    if (!doc.path) throw new Error('请先选择保存位置。')
    const documents = (await services())[0]
    const request = { path: doc.path, content: doc.content, expectedVersion: doc.version ?? '', force: false,
      newline: saveAs ? doc.newline ?? 'LF' : '', bom: doc.bom ?? false }
    return payload(await (saveAs ? documents.SaveAs(request) : documents.Save(request)))
  }
  private persist(operation: () => Promise<void>) {
    const result = this.persistence.catch(() => {}).then(operation)
    this.persistence = result
    return result
  }
  updateConfig(config: AppConfig) {
    return this.persist(async () => { await (await services())[1].UpdateConfig({ ...config, checkUpdates: config.checkUpdates ?? true, mcpHttp: { enabled: false, port: 27182, token: '' } }) })
  }
  saveSession(session: SavedSession) {
    return this.persist(async () => {
      const { Session } = await import('../../bindings/github.com/lyone0x/kern/internal/appstate/models')
      await (await services())[1].SaveSession(new Session(session))
    })
  }
  async minimize() { await (await services())[2].Minimize() }
  async toggleMaximize() { await (await services())[2].ToggleMaximize() }
  async ready() { await (await services())[2].Ready() }
  async close() { await this.persistence; await (await services())[2].Close() }
  async onCloseRequested(listener: () => void) {
    const { Events } = await import('@wailsio/runtime')
    return Events.On('app:close_requested', listener)
  }
  async onOpenFiles(listener: () => void) {
    const { Events } = await import('@wailsio/runtime')
    return Events.On('app:open_files', listener)
  }
  async nextOpenFiles(ack: number) { return (await services())[2].NextOpenFiles(ack) }
  async trackOpenPaths(paths: string[]) { await (await services())[0].TrackOpenPaths(paths) }
  async onExternalChange(listener: (change: ExternalChange) => void) {
    const { Events } = await import('@wailsio/runtime')
    return Events.On('document:external_changed', event => listener(event.data as ExternalChange))
  }
  async onTreeChange(listener: (change: TreeChange) => void) {
    const { Events } = await import('@wailsio/runtime')
    return Events.On('workspace:tree_changed', event => listener(event.data as TreeChange))
  }
  async onAssetsChanged(listener: (documents: string[]) => void) {
    const { Events } = await import('@wailsio/runtime')
    return Events.On('assets:changed', event => listener(event.data as string[]))
  }
  async onWatchError(listener: (message: string) => void) {
    const { Events } = await import('@wailsio/runtime')
    return Events.On('workspace:watch_error', event => listener((event.data as { message: string }).message))
  }
  async onSearchIndexChanged(listener: () => void) {
    const { Events } = await import('@wailsio/runtime')
    return Events.On('search:index_changed', listener)
  }
  async quickOpen(query: string, signal?: AbortSignal) {
    const service = await search()
    signal?.throwIfAborted()
    const call = service.QuickOpen(query)
    const cancel = () => { void call.cancel().catch(() => {}) }
    signal?.addEventListener('abort', cancel, { once: true })
    try { const results = await call; signal?.throwIfAborted(); return results }
    finally { signal?.removeEventListener('abort', cancel) }
  }
  async searchContent(documents: DocumentPayload[], query: string, signal?: AbortSignal, onFirstPage?: (matches: SearchMatch[]) => void) {
    const [service, {Events}] = await Promise.all([search(), import('@wailsio/runtime')])
    signal?.throwIfAborted()
    const requestId = `search-${++searchRequest}`
    const off = onFirstPage && Events.On('search:first_page', event => {
      const data = event.data as {requestId: string; matches: SearchMatch[]}
      if (data.requestId === requestId && !signal?.aborted) onFirstPage(data.matches)
    })
    const call = service.SearchText(query, { requestId, limit: 500, openDocuments: documents.map(doc => ({
      documentId: doc.id, path: doc.path ?? '', name: doc.name, content: doc.content,
    })) })
    const cancel = () => { void service.CancelSearch(requestId).catch(() => {}); void call.cancel().catch(() => {}) }
    signal?.addEventListener('abort', cancel, { once: true })
    try { const results = await call; signal?.throwIfAborted(); return results }
    finally { off?.(); signal?.removeEventListener('abort', cancel) }
  }
}
