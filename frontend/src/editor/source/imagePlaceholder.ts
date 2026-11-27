import { EditorState, Transaction } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import { settledImageChanges } from '../imageTokens'

class PendingImage extends WidgetType {
  toDOM() { const span = document.createElement('span'); span.className = 'image-fallback'; span.textContent = '正在保存图片…'; return span }
}
const pendingImages = ViewPlugin.fromClass(class {
  decorations
  constructor(view: EditorView) { this.decorations = this.find(view) }
  update(update: { view: EditorView; docChanged: boolean }) { if (update.docChanged) this.decorations = this.find(update.view) }
  find(view: EditorView) {
    const ranges = Array.from(view.state.doc.toString().matchAll(/!\[图片\]\(kern-import-[a-f\d-]+\)/g), match =>
      Decoration.replace({ widget: new PendingImage() }).range(match.index, match.index + match[0].length))
    return Decoration.set(ranges)
  }
}, { decorations: value => value.decorations })
export const imagePlaceholders = [pendingImages, EditorView.atomicRanges.of(view => view.plugin(pendingImages)?.decorations ?? Decoration.none),
  EditorState.transactionFilter.of(tr => {
    if (!tr.docChanged) return tr
    const changes = settledImageChanges(tr.newDoc.toString())
    return changes.length ? [tr, { changes, sequential: true, annotations: Transaction.addToHistory.of(false) }] : tr
  })]
