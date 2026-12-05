/**
 * Key edits made while trying the editor signed out. Signing in leaves the page, so the edits are
 * stashed per key (layer node name, key position, binding text) and replayed onto the repository
 * the user loads. Only key bindings carry over: replaying whole sample files could overwrite the
 * user's own config.
 */

/** One changed key: which layer (by node name), which position, and the new binding text. */
export interface KeyEdit {
  layer: string
  key: number
  binding: string
}

/** What replaying the stash did. */
export interface ReplayResult {
  applied: number
  skipped: number
}

const STASH_KEY = 'adv360-editor:try-edits'

/** The minimum of the editor the helpers need: layers, changed keys and a binding setter. */
export interface KeyEditTarget {
  layers: readonly { name: string; bindings: readonly { text: string }[] }[]
  changedKeys(layer: number): Set<number>
  setBinding(layer: number, key: number, binding: string): void
}

/**
 * Lists every key whose binding differs from the baseline.
 * @param target - The editor's layers and change tracking.
 * @returns The changed keys with their new bindings.
 */
export function collectKeyEdits(target: KeyEditTarget): KeyEdit[] {
  return target.layers.flatMap((layer, index) =>
    [...target.changedKeys(index)].flatMap((key) => {
      const binding = layer.bindings[key]?.text
      return binding ? [{ layer: layer.name, key, binding }] : []
    }),
  )
}

/**
 * Applies stashed edits where the same layer and key exist; the rest are skipped.
 * @param target - The editor to change.
 * @param edits - Edits from collectKeyEdits.
 * @returns How many applied and how many were skipped.
 */
export function replayKeyEdits(target: KeyEditTarget, edits: readonly KeyEdit[]): ReplayResult {
  let applied = 0
  for (const edit of edits) {
    const index = target.layers.findIndex((layer) => layer.name === edit.layer)
    if (index < 0 || edit.key >= (target.layers[index]?.bindings.length ?? 0)) continue
    try {
      target.setBinding(index, edit.key, edit.binding)
      applied++
    } catch {
      /* A binding this config cannot express is skipped. */
    }
  }
  return { applied, skipped: edits.length - applied }
}

/**
 * Saves edits for the page that loads after sign-in. Storage failures drop the stash.
 * @param edits - The edits to keep; an empty list clears the stash.
 */
export function stashKeyEdits(edits: readonly KeyEdit[]): void {
  try {
    if (edits.length) window.sessionStorage.setItem(STASH_KEY, JSON.stringify(edits))
    else window.sessionStorage.removeItem(STASH_KEY)
  } catch {
    /* Storage can be blocked; the edits are then not carried over. */
  }
}

/**
 * Reads and removes the stash, so it is replayed at most once.
 * @returns The stashed edits, or an empty list.
 */
export function takeKeyEdits(): KeyEdit[] {
  try {
    const raw = window.sessionStorage.getItem(STASH_KEY)
    window.sessionStorage.removeItem(STASH_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (edit): edit is KeyEdit =>
        !!edit &&
        typeof edit.layer === 'string' &&
        Number.isInteger(edit.key) &&
        edit.key >= 0 &&
        typeof edit.binding === 'string',
    )
  } catch {
    return []
  }
}
