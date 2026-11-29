import { expect, it, vi } from 'vitest'
vi.mock('../platform', () => ({ platform: { kind: 'wails' } }))
import { receiveUpdate, useUpdate } from './updateState'
import type { UpdateState } from '../platform/updateContract'
it('keeps the newer download state when an older check response arrives late', () => {
  const checking: UpdateState = { revision: 1, status: 'checking', current: '0.2.0', kind: 'installed', automatic: true, candidate: null, received: 0, code: '', message: '', retryAt: '', checkedAt: '' }
  useUpdate.setState({ state: null }); receiveUpdate(checking)
  receiveUpdate({ ...checking, revision: 3, status: 'downloading', received: 128 })
  receiveUpdate({ ...checking, revision: 2, status: 'available' })
  expect(useUpdate.getState().state).toMatchObject({ revision: 3, status: 'downloading', received: 128 })
})
