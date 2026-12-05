import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorStore, loadFixtureFiles } from '../../src/lib/editor-state'
import {
  collectKeyEdits,
  replayKeyEdits,
  stashKeyEdits,
  takeKeyEdits,
} from '../../src/lib/editor-state/tryEdits'
import { ADV360_PROFILE } from '../../src/lib/profile'

const make = () => createEditorStore(loadFixtureFiles(), ADV360_PROFILE)
const targetOf = (store: ReturnType<typeof make>) => ({
  layers: store.getSnapshot().model.layers,
  changedKeys: store.changedKeys,
  setBinding: store.setBinding,
})

afterEach(() => vi.unstubAllGlobals())

describe('carrying edits across sign-in', () => {
  it('collects changed keys and replays them onto a fresh baseline', () => {
    const trial = make()
    trial.setBinding(0, 3, '&kp Z')
    trial.setBinding(1, 5, '&kp Q')
    const edits = collectKeyEdits(targetOf(trial))
    expect(edits).toHaveLength(2)

    const loaded = make()
    expect(replayKeyEdits(targetOf(loaded), edits)).toEqual({ applied: 2, skipped: 0 })
    expect(loaded.getSnapshot().model.layers[0]?.bindings[3]?.text).toBe('&kp Z')
    expect(loaded.getSnapshot().model.layers[1]?.bindings[5]?.text).toBe('&kp Q')
    expect(loaded.getSnapshot().files).toEqual(trial.getSnapshot().files)
  })

  it('skips edits for layers or keys the loaded keymap does not have', () => {
    const loaded = make()
    const result = replayKeyEdits(targetOf(loaded), [
      { layer: 'no_such_layer', key: 0, binding: '&kp A' },
      { layer: loaded.getSnapshot().model.layers[0]!.name, key: 9999, binding: '&kp A' },
    ])
    expect(result).toEqual({ applied: 0, skipped: 2 })
    expect(loaded.getSnapshot().dirty).toBe(false)
  })

  it('stashes once and drops malformed entries', () => {
    const values = new Map<string, string>()
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      },
    })
    stashKeyEdits([{ layer: 'default_layer', key: 1, binding: '&kp A' }])
    values.set(
      'adv360-editor:try-edits',
      JSON.stringify([
        { layer: 'default_layer', key: 1, binding: '&kp A' },
        { layer: 'x', key: -1, binding: '&kp B' },
        null,
      ]),
    )
    expect(takeKeyEdits()).toEqual([{ layer: 'default_layer', key: 1, binding: '&kp A' }])
    expect(takeKeyEdits()).toEqual([])
  })
})
