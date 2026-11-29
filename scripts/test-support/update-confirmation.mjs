import { setTimeout as delay } from 'node:timers/promises'

export function updateConfirmationSnapshot() {
  if (document.querySelector('.dialog-actions')) return { status: 'confirmation' }
  const message = document.querySelector('.toast span')?.textContent ?? ''
  if (message === '请等待当前输入或文件操作完成后再更新。' || message === '编辑状态已变化，请稍后重试更新。') {
    return { status: 'retry', message }
  }
  if (message) return { status: 'error', message }
  return { status: 'waiting' }
}

// File-attribute fixtures can overlap the editor's asynchronous external check.
// Respect the explicit retry response, as a user would. Never repeat an unknown
// outcome or an arbitrary failure, and never bypass the draft confirmation.
export async function requestUpdateConfirmation(c, { request, assertPreserved }, timeout = 15000) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    await request()
    const end = Date.now() + timeout
    let retry = false
    while (Date.now() < end) {
      const state = await c.evaluate(updateConfirmationSnapshot)
      if (state.status === 'confirmation') return
      if (state.status === 'error') throw Error(`Update preparation failed: ${state.message}`)
      if (state.status === 'retry') {
        await assertPreserved()
        if (attempt === 3) throw Error(`Update remained blocked after three explicit retries: ${state.message}`)
        console.log(`Update preparation deferred by editor check (attempt ${attempt}): ${state.message}`)
        retry = true
        break
      }
      await delay(75)
    }
    if (!retry) throw Error('Update did not show a save confirmation or an explicit retry response')
    await delay(75)
  }
}
