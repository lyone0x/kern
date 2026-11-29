import type { EditorContext } from './context'
import { importImages } from './imageImport'

/** The native file picker provides bytes; the existing import pipeline owns
 * validation, first save, placeholders, disk writes and document identity. */
export function pickImages(documentId: string, context: EditorContext, report: (message: string) => void) {
  context.insertion?.run('image')
  const input = document.createElement('input')
  input.type = 'file'; input.accept = '.png,.jpg,.jpeg,.webp,.gif,.svg,.avif'; input.multiple = true; input.hidden = true
  input.setAttribute('aria-label', '选择导入图片')
  const dispose = () => input.remove()
  input.addEventListener('cancel', dispose, { once: true })
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? []); dispose()
    if (!files.length) return
    try { context.insertion?.run('image') }
    catch (error) { report(error instanceof Error ? error.message : '编辑位置已改变，请重新插入。'); return }
    void importImages(documentId, files)
  }, { once: true })
  document.body.append(input)
  try { input.click() } catch { dispose(); report('无法打开图片选择，请拖入或粘贴图片。') }
}
