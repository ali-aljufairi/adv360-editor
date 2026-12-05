import { hasPrimaryModifier, type ResolvedPlatform } from '../keycodes/platform'

/**
 * Resolve batch shortcuts only while the board owns focus, never in an editable control.
 * Copy, paste and cut use Command on a Mac and Control elsewhere; with no platform, either.
 */
export function batchShortcut(
  event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean },
  boardFocused: boolean,
  platform?: ResolvedPlatform,
): 'edit.copy' | 'edit.paste' | 'edit.cut' | null {
  const primary = platform ? hasPrimaryModifier(event, platform) : event.metaKey || event.ctrlKey
  if (!boardFocused || !primary || event.altKey || event.shiftKey) return null
  switch (event.key.toLowerCase()) {
    case 'c':
      return 'edit.copy'
    case 'v':
      return 'edit.paste'
    case 'x':
      return 'edit.cut'
    default:
      return null
  }
}
