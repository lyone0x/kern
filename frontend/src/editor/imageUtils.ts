import { platform } from '../platform'

export const imageMarkdown = (src: string) => `![图片](${src})`
export const isImageFile = (file: File) => /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(file.name)
export function imageURL(src: string, docPath: string | null): string | null {
  if (src.startsWith('kern-import-')) return null
  if (/^https?:\/\//i.test(src)) return src
  if (/^[a-z][a-z\d+.-]*:/i.test(src) || src.startsWith('//')) return null
  if (platform.kind === 'wails') return docPath ? `/__kern_asset__?${new URLSearchParams({ doc: docPath, rel: src })}` : null
  // Browser preview has no access to arbitrary local images.
  return src.startsWith('/icons/') ? src : null
}
