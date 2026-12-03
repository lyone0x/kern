export type EditorMode = 'wysiwyg' | 'source'
export type Theme = 'light' | 'dark'
export type WidthMode = 'standard' | 'wide' | 'full'

export interface MountedDir {
  id: string
  name: string
  path: string
  collapsed: boolean
}

export interface DocumentPayload {
  id: string
  path: string | null
  name: string
  content: string
  sizeBytes: number
  forceCM6: boolean
  modTime: number
  version?: string
  newline?: 'LF' | 'CRLF'
  bom?: boolean
  readOnly?: boolean
}

export interface SearchMatch {
  documentId: string
  fileName: string
  path: string | null
  lineNumber: number
  preview: string
}

export interface SearchResults { matches: SearchMatch[]; truncated: boolean; skipped: number }
export interface QuickFile { documentId?: string; name: string; path: string | null; rootPath?: string }

export interface AppConfig {
  theme: Theme
  width: WidthMode
  fontSize: number
  checkUpdates?: boolean
  showHidden: boolean
  roots: string[]
  agentAllowedRoots: string[]
  largeFileBytes: number
  largeFileLines: number
}
export interface ExternalChange { path: string; newVersion: string; deleted: boolean }
export interface TreeChange { rootPath: string; changedDirs: string[] }
export interface TreeEntry { path: string; name: string; isDir: boolean; hidden?: boolean }
export interface SavedSession {
  tabs: string[]
  activePath: string
  recentPaths?: string[]
  collapsedRoots: string[]
  expandedDirs?: string[]
  leftOpen: boolean
  rightOpen: boolean
  leftWidth: number
  rightWidth: number
}
export interface StartupState {
  config: AppConfig
  session: SavedSession
  initialPaths: string[]
}
export type SaveResult = Partial<DocumentPayload> & { modTime: number }

/** Native capabilities are absent in the browser preview, never simulated as disk success. */
export interface Platform {
  readonly agent?: import('./agentContract').AgentPort
  readonly updates?: import('./updateContract').UpdatePort
  readonly mcp?: import('./mcpContract').MCPPort
  readonly kind: 'browser-preview' | 'wails'
  saveDocument(document: DocumentPayload, saveAs?: boolean): Promise<SaveResult | null>
  searchContent(documents: DocumentPayload[], query: string, signal?: AbortSignal, onFirstPage?: (matches: SearchMatch[]) => void): Promise<SearchResults>
  quickOpen?(query: string, signal?: AbortSignal): Promise<QuickFile[]>
  saveImageAsset?(path: string, image: File, signal?: AbortSignal): Promise<string>
  resolveImagePath?(path: string, reference: string, signal?: AbortSignal): Promise<string>
  onSearchIndexChanged?(listener: () => void): Promise<() => void>
  loadState?(): Promise<StartupState>
  openDocument?(path: string): Promise<DocumentPayload>
  pickFolder?(): Promise<string>
  getWorkspaces?(): Promise<string[]>
  addRoot?(path: string): Promise<string[]>
  removeRoot?(path: string): Promise<string[]>
  pinFileDir?(path: string): Promise<string[]>
  listDir?(path: string): Promise<TreeEntry[]>
  setShowHidden?(show: boolean): Promise<void>
  createEntry?(parent: string, name: string, isDir: boolean): Promise<TreeEntry>
  renameEntry?(path: string, name: string): Promise<TreeEntry>
  trashEntry?(path: string): Promise<void>
  revealEntry?(path: string): Promise<void>
  pickFile?(): Promise<string>
  pickSaveFile?(name: string): Promise<string>
  updateConfig?(config: AppConfig): Promise<void>
  saveSession?(session: SavedSession): Promise<void>
  minimize?(): Promise<void>
  toggleMaximize?(): Promise<void>
  close?(): Promise<void>
  ready?(): Promise<void>
  onCloseRequested?(listener: () => void): Promise<() => void>
  onOpenFiles?(listener: () => void): Promise<() => void>
  nextOpenFiles?(ack: number): Promise<{ id: number; paths: string[]; line?: number }>
  trackOpenPaths?(paths: string[]): Promise<void>
  onExternalChange?(listener: (change: ExternalChange) => void): Promise<() => void>
  onTreeChange?(listener: (change: TreeChange) => void): Promise<() => void>
  onAssetsChanged?(listener: (documents: string[]) => void): Promise<() => void>
  onWatchError?(listener: (message: string) => void): Promise<() => void>
}

export function appError(error: unknown): { code: string; message: string } {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { code?: string; message?: string; cause?: unknown }
    if (candidate.cause) return appError(candidate.cause)
    return { code: candidate.code ?? 'UNKNOWN', message: candidate.message ?? '操作失败，请重试。' }
  }
  return { code: 'UNKNOWN', message: String(error) }
}

export function isInsideDirectory(path: string | null, directory: string): boolean {
  if (!path) return false
  const normalize = (value: string) => value.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
  return normalize(path) === normalize(directory) || normalize(path).startsWith(`${normalize(directory)}/`)
}
