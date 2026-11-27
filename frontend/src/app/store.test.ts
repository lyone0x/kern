import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { isDirty, useAppStore } from './store'
import { platform } from '../platform/browser'
import { isInsideDirectory } from '../platform/contract'

beforeEach(() => { vi.useFakeTimers(); useAppStore.getState().loadScene('normal') })
afterEach(() => { vi.useRealTimers() })

const state = () => useAppStore.getState()

describe('document preview sessions', () => {
  it('keeps edits made during a save dirty, and does not close that document', async () => {
    state().editDocument('arch', '# Snapshot A')
    const saving = state().saveDocument('arch')
    state().editDocument('arch', '# Snapshot B')
    await vi.advanceTimersByTimeAsync(200)
    expect(await saving).toBe(false)
    expect(state().documents.arch.savedContent).toBe('# Snapshot A')
    expect(state().documents.arch.content).toBe('# Snapshot B')
    state().closeDocument('arch')
    expect(state().tabs).toContain('arch')
    expect(isDirty(state().documents.arch)).toBe(true)
  })

  it('retains dirty content and the close dialog when saving fails', async () => {
    state().editDocument('arch', '# Keep this text')
    state().requestClose('arch')
    platform.simulateSaveFailure()
    const saving = state().saveDocument('arch')
    await vi.advanceTimersByTimeAsync(200)
    expect(await saving).toBe(false)
    expect(state().documents.arch.content).toBe('# Keep this text')
    expect(state().documents.arch.saveState).toBe('error')
    expect(state().closeRequest).toBe('arch')
    expect(state().tabs).toContain('arch')
  })

  it('allows closing the last clean tab and opening a new untitled document', () => {
    for (const id of [...state().tabs]) state().requestClose(id)
    expect(state().tabs).toEqual([])
    expect(state().activeId).toBeNull()
    state().newDocument()
    const doc = state().documents[state().activeId!]
    expect(doc.path).toBeNull()
    expect(state().tabs).toHaveLength(1)
  })

  it('retains a saved untitled document in preview memory after closing', async () => {
    state().newDocument()
    const id = state().activeId!
    state().editDocument(id, '# Saved draft')
    const saving = state().saveDocument(id)
    await vi.advanceTimersByTimeAsync(200)
    expect(await saving).toBe(true)
    state().closeDocument(id)
    expect(state().documents[id].content).toBe('# Saved draft')
    expect(state().documents[id].path).toBeNull()
    state().openDocument(id)
    expect(state().activeId).toBe(id)
  })

  it('discards edits only after an explicit close choice', () => {
    const original = state().documents.arch.content
    state().editDocument('arch', '# Changed')
    state().requestClose('arch')
    expect(state().closeRequest).toBe('arch')
    state().cancelClose()
    expect(state().documents.arch.content).toBe('# Changed')
    state().closeDocument('arch', true)
    state().openDocument('arch')
    expect(state().documents.arch.content).toBe(original)
  })

  it('blocks saves until an external conflict is resolved and preserves the chosen side', async () => {
    state().loadScene('conflict')
    const local = state().documents.arch.content
    const external = state().documents.arch.externalContent
    expect(await state().saveDocument('arch')).toBe(false)
    state().resolveConflict('arch', false)
    expect(state().documents.arch.content).toBe(local)
    expect(state().documents.arch.savedContent).toBe(external)
    expect(isDirty(state().documents.arch)).toBe(true)
    state().loadScene('conflict')
    state().resolveConflict('arch', true)
    expect(state().documents.arch.content).toBe(external)
    expect(isDirty(state().documents.arch)).toBe(false)
  })

  it('keeps open documents when removing their mounted directory', () => {
    state().removeDirectory('notes')
    expect(state().tabs).toContain('arch')
    expect(state().documents.arch.path).toBe('D:\\Notes\\架构设计.md')
    state().pinDocument('arch')
    expect(state().directories.some(dir => isInsideDirectory(state().documents.arch.path, dir.path))).toBe(true)
  })

  it('prevents a large file from entering rich-text mode', () => {
    state().openDocument('log')
    state().toggleMode()
    expect(state().documents.log.mode).toBe('source')
  })
})

describe('Windows directory membership', () => {
  it('matches case and separators, but never adjacent directory prefixes', () => {
    expect(isInsideDirectory('d:/notes/a.md', 'D:\\Notes\\')).toBe(true)
    expect(isInsideDirectory('D:\\Notes-backup\\a.md', 'D:\\Notes')).toBe(false)
    expect(isInsideDirectory(null, 'D:\\Notes')).toBe(false)
  })
})
