import { imageMarkdown } from './imageUtils'

// Import IDs live only in the draft while IO is pending. Settled IDs are kept so
// undo/redo can never resurrect an unfinished URL after an upload finishes.
const settled = new Map<string, string | null>()
export function settleImage(token: string, src: string | null) { settled.set(token, src) }
export function settledImage(token: string) { return settled.get(token) }
export function settledImageChanges(content: string) {
  const changes: { from: number; to: number; insert: string }[] = []
  if (!content.includes('kern-import-')) return changes
  for (const [token, src] of settled) {
    const needle = src === null && content.includes(imageMarkdown(token)) ? imageMarkdown(token) : token
    for (let from = content.indexOf(needle); from >= 0; from = content.indexOf(needle, from + needle.length))
      changes.push({ from, to: from + needle.length, insert: src ?? '' })
  }
  return changes.sort((a, b) => a.from - b.from)
}
