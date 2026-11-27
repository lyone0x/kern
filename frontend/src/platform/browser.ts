import type { DocumentPayload, Platform } from './contract'

export class BrowserPlatform implements Platform {
  readonly kind = 'browser-preview' as const
  private files = new Map<string, DocumentPayload>()
  private failNextSave = false

  simulateSaveFailure() { this.failNextSave = true }

  async saveDocument(document: DocumentPayload) {
    const shouldFail = this.failNextSave
    this.failNextSave = false
    await new Promise(resolve => setTimeout(resolve, 180))
    if (shouldFail) throw new Error('预览：保存失败。你的编辑仍保留在当前标签中。')
    const modTime = Date.now()
    this.files.set(document.id, { ...document, modTime })
    return { modTime }
  }

  async searchContent(documents: DocumentPayload[], query: string) {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return { matches: [], truncated: false, skipped: 0 }
    const matches = documents.flatMap(doc => doc.content.split('\n').flatMap((line, index) =>
      line.toLocaleLowerCase().includes(needle)
        ? [{ documentId: doc.id, fileName: doc.name, path: doc.path, lineNumber: index + 1, preview: line.trim() }]
        : [],
    ))
    return { matches: matches.slice(0, 500), truncated: matches.length > 500, skipped: 0 }
  }
}

export const platform = new BrowserPlatform()
