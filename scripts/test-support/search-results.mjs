import { setTimeout as delay } from 'node:timers/promises'

// Observe completion and its result in one renderer turn. Index invalidation
// may start another search between separate CDP commands, clearing the list.
export function searchSnapshot(query) {
  const input = document.querySelector('input[role="combobox"]')
  const list = document.querySelector('.search-results')
  const message = document.querySelector('.search-message')?.textContent ?? ''
  if (input?.value !== query || list?.getAttribute('aria-busy') !== 'false') return null
  if (message.includes('失败')) throw Error(message)
  const titles = [...list.querySelectorAll('.search-result')].map(item => item.title)
  // A DOM input assignment precedes React's onChange commit. For a non-empty
  // query an empty, idle panel is complete only when it says no matches.
  if (!titles.length && query.trim() && !message.startsWith('没有匹配结果')) return null
  return { titles }
}

export async function settledSearchResults(c, query, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const snapshot = await c.evaluate(searchSnapshot, query)
    if (snapshot !== null) return snapshot.titles
    await delay(75)
  }
  throw Error(`Search did not settle for ${JSON.stringify(query)}`)
}
