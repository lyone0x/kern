import { setTimeout as delay } from 'node:timers/promises'

// Drive a visible control through the WebView input path. DOM .click() can
// target a newly inserted portal before it is laid out or ready for pointer input.
export async function clickControl(c, target, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const point = await c.evaluate(async target => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const candidates = target.selector ? [...document.querySelectorAll(target.selector)]
        : [...document.querySelectorAll('button')].filter(button => button.textContent.trim() === target.text)
      for (const element of candidates) {
        if (element.disabled || element.closest('[inert]')) continue
        const box = element.getBoundingClientRect()
        if (!box.width || !box.height || getComputedStyle(element).visibility !== 'visible') continue
        const x = box.x + box.width / 2, y = box.y + box.height / 2
        if (!element.contains(document.elementFromPoint(x, y))) continue
        return { x, y }
      }
      return null
    }, target)
    if (point) {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
      await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1 })
      await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', buttons: 0, clickCount: 1 })
      return
    }
    await delay(75)
  }
  throw Error(`Control was not available for pointer input: ${JSON.stringify(target)}`)
}
