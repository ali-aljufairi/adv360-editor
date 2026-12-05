import { describe, expect, it } from 'vitest'
import { batchShortcut } from '../../src/lib/commands/shortcuts'
import { hasPrimaryModifier } from '../../src/lib/keycodes/platform'
import { resolveBindings } from '../../src/lib/navigation/schemes'

const press = (key: string, mods: { meta?: boolean; ctrl?: boolean } = {}) => ({
  key,
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  altKey: false,
  shiftKey: false,
})

describe('shortcuts follow the operating system', () => {
  it('treats Command as primary on a Mac and Control elsewhere', () => {
    expect(hasPrimaryModifier(press('k', { meta: true }), 'mac')).toBe(true)
    expect(hasPrimaryModifier(press('k', { ctrl: true }), 'mac')).toBe(false)
    expect(hasPrimaryModifier(press('k', { ctrl: true }), 'windows')).toBe(true)
    expect(hasPrimaryModifier(press('k', { meta: true }), 'windows')).toBe(false)
    expect(hasPrimaryModifier(press('k', { ctrl: true }), 'linux')).toBe(true)
  })

  it('copies with Cmd+C on a Mac and Ctrl+C on Windows, not the other way round', () => {
    expect(batchShortcut(press('c', { meta: true }), true, 'mac')).toBe('edit.copy')
    expect(batchShortcut(press('c', { ctrl: true }), true, 'mac')).toBeNull()
    expect(batchShortcut(press('c', { ctrl: true }), true, 'windows')).toBe('edit.copy')
    expect(batchShortcut(press('c', { meta: true }), true, 'windows')).toBeNull()
  })

  it('lists only the platform form of undo, redo and jumps', () => {
    const mac = resolveBindings('arrows', {}, { arrowsAlwaysOn: false, platform: 'mac' })
    expect(mac.undo).toEqual(['Meta-z'])
    expect(mac.redo).toEqual(['Meta-S-z'])
    expect(mac.first).toEqual(['Meta-ArrowUp'])
    const windows = resolveBindings('arrows', {}, { arrowsAlwaysOn: false, platform: 'windows' })
    expect(windows.undo).toEqual(['C-z'])
    expect(windows.redo).toEqual(['C-S-z', 'C-y'])
    expect(windows.first).toEqual(['C-Home'])
  })

  it('moves with Alt in the Emacs scheme off the Mac, and Control on a Mac', () => {
    const mac = resolveBindings('emacs', {}, { arrowsAlwaysOn: false, platform: 'mac' })
    expect([mac.left, mac.right, mac.up, mac.down]).toEqual([['C-b'], ['C-f'], ['C-p'], ['C-n']])
    const windows = resolveBindings('emacs', {}, { arrowsAlwaysOn: false, platform: 'windows' })
    expect([windows.left, windows.right, windows.up, windows.down]).toEqual([
      ['M-b'],
      ['M-f'],
      ['M-p'],
      ['M-n'],
    ])
    expect([windows.next, windows.prev]).toEqual([['M-S-f'], ['M-S-b']])
    // Nothing on Windows needs Control to move, so Ctrl+K, Ctrl+F, Ctrl+N stay with the app/browser.
    const movement = ['left', 'right', 'up', 'down', 'next', 'prev', 'rowStart', 'rowEnd'] as const
    for (const action of movement)
      expect(windows[action].some((key) => key.startsWith('C-'))).toBe(false)
  })

  it('keeps both forms when the platform is unknown', () => {
    const table = resolveBindings('arrows', {}, { arrowsAlwaysOn: false })
    expect(table.undo).toEqual(['Meta-z', 'C-z'])
  })
})
