import { useActiveProfile } from '../../lib/profile/active'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Board, type BatchCommand, type SelectModifier } from '../board/Board'
import { ContextMenu, type ContextMenuItem } from '../board/ContextMenu'
import { LayerTabs } from '../board/LayerTabs'
import {
  AddLayerDialog,
  CopyLayerDialog,
  DeleteLayerDialog,
  RenameLayerDialog,
  SwapLayerDialog,
} from '../layers/LayerDialogs'
import type { LayerReference } from '../layers/LayerDialogs'
import { layerAccentOf } from '../board/bindings'
import { ChangesBar, SyncFeedback } from '../github/ChangesBar'
import { ChangesDetails } from '../github/ChangesDetails'
import { ProblemsPanel } from '../panels/ProblemsPanel'
import { issueKeysFor } from '../panels/issues'
import { BindingPicker } from '../picker/BindingPicker'
import { ThemePicker } from '../theme-picker/ThemePicker'
import { CommandPalette } from '../command-palette/CommandPalette'
import { buildCommands } from '../../lib/commands'
import { hasPrimaryModifier, resolvePlatform } from '../../lib/keycodes/platform'
import { BehaviorsDrawer } from '../behaviors/BehaviorsDrawer'
import { useTheme } from '../../lib/theme/ThemeProvider'
import { useEditor } from '../../lib/editor-state'
import {
  collectKeyEdits,
  replayKeyEdits,
  stashKeyEdits,
  takeKeyEdits,
} from '../../lib/editor-state/tryEdits'
import { defaultCommitMessage, useSync } from '../../lib/github-sync'
import { BuildPanel } from '../github/BuildPanel'
import { ExportDialog } from '../export/ExportDialog'
import { AccountMenu, GitHubMark, SignInButton, SyncHeader } from '../github/SyncHeader'
import { ProfileSelect } from '../github/ProfileSelect'
import { syncErrorText } from '../github/errorText'
import { useSettings } from '../../lib/settings/context'
import { useBoardNavigation } from '../../lib/settings/useBoardNavigation'
import type { Action } from '../../lib/navigation/actions'
import { shouldHandleKeydown } from '../../lib/navigation/keys'
import {
  collectPreferredNames,
  formatBinding as formatPickerBinding,
  type BindingValue,
} from '../../lib/keycodes/binding'
import type { Issue } from '../../lib/zmk/types'
import { CheatSheet, SettingsDialog } from './Dialog'
import { SidePanel, focusStaysInside } from './SidePanel'
import { PickerPopover } from './PickerPopover'
import { layerOfIssue, layerTabsOf, legendContextOf, pickerInputsOf } from './editorModel'

/** localStorage key for the "Combos" toggle. */
const COMBOS_KEY = 'adv360.editor.showCombos'
/** Viewports narrower than this use the bottom sheet for the binding picker. */
const NARROW_QUERY = '(max-width: 639px)'

/** Which layer dialog is open. */
type LayerDialogState =
  | { kind: 'add' }
  | { kind: 'rename'; index: number }
  | { kind: 'delete'; index: number; references: LayerReference[] }
  | { kind: 'copy'; index: number }
  | { kind: 'swap-layers'; key: number }

/** The binding picker's target: which layer and key it edits, and where to draw it. */
interface PickerTarget {
  layer: number
  key: number
  /** Batch assign: every key the chosen binding is written to. Absent for a single key. */
  keys?: number[]
  anchor: { top: number; bottom: number; left: number } | null
}

/** Reads a boolean preference, falling back when storage is unavailable. */
/** Panels that can be docked beside the board. */
type PanelName = 'behaviors' | 'settings' | 'build' | 'export' | 'shortcuts'

/**
 * Class for a top-bar toggle: text with an underline when active, never a fill.
 * @param active - Whether the panel or option is showing.
 * @returns The Tailwind class string.
 */
function navButton(active: boolean): string {
  return `border-b border-transparent px-1 py-1 text-sm ${
    active
      ? 'border-accent-primary text-primary'
      : 'border-transparent text-secondary hover:text-primary'
  }`
}

function readCombosPreference(): boolean {
  try {
    return window.localStorage.getItem(COMBOS_KEY) !== 'false'
  } catch {
    return true
  }
}

/** Reads whether the viewport is narrow, and follows resizes. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const query = window.matchMedia(NARROW_QUERY)
    const update = () => setNarrow(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return narrow
}

/** Message from a thrown value, for the notice line. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong'
}

/**
 * The editor page: the board, layer tabs, binding picker, problems, pending changes, theme and
 * settings. State and edits come from the editor store; this component wires them together.
 * Must render inside EditorProvider and SettingsProvider.
 * @returns The editor page.
 */
export function EditorPage() {
  const editor = useEditor()
  const profileContext = useActiveProfile()
  const { activeProfile } = profileContext
  const { settings, setPlatform, updateNavigation } = useSettings()
  /** Command on a Mac, Control elsewhere: shortcuts and their labels follow this. */
  const displayPlatform = resolvePlatform(settings.platform)
  const theme = useTheme()
  const narrow = useNarrow()
  const { model, layout, issues, activeLayer, selectedKey, profile, files } = editor
  const { scheme, arrowsAlwaysOn, wrap, custom } = settings.navigation

  const [picker, setPicker] = useState<PickerTarget | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [themeOpen, setThemeOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [commitMessage, setCommitMessage] = useState('')
  const [discarded, setDiscarded] = useState(false)
  const editorFocusRef = useRef<HTMLElement>(null)
  /** The one docked side panel, if any. */
  const [panel, setPanel] = useState<PanelName | null>(null)
  /** True while keyboard focus is inside the docked panel; board keys then pause. */
  const [dockFocused, setDockFocused] = useState(false)
  const sync = useSync()
  /** The sync error the user dismissed, compared by identity. */
  const [dismissedError, setDismissedError] = useState<unknown>(null)
  const [authNotice, setAuthNotice] = useState<string | null>(null)
  const [combosOn, setCombosOn] = useState(true)
  const [notice, setNotice] = useState<string | null>(null)
  const [layerDialog, setLayerDialog] = useState<LayerDialogState | null>(null)
  /** The key context menu's anchor point in viewport pixels, or null when closed. */
  const [keyMenu, setKeyMenu] = useState<{ x: number; y: number } | null>(null)
  /** Key chosen by "Swap with…"; the next key clicked on the board is the other half. */
  const [swapFrom, setSwapFrom] = useState<number | null>(null)
  /** Run a layer edit; on failure (e.g. a layer number written as an expression) show why. */
  const runLayerAction = (action: () => void, close = true) => {
    try {
      action()
      if (close) setLayerDialog(null)
      setNotice(null)
    } catch (error) {
      setLayerDialog(null)
      setNotice(error instanceof Error ? error.message : 'That layer change is not possible here.')
    }
  }

  const layerCount = model.layers.length
  const modalOpen =
    picker !== null || paletteOpen || themeOpen || layerDialog !== null || keyMenu !== null
  const boardKeysOff = modalOpen || dockFocused || sync.phase === 'committing'

  /** Opens a panel, or closes the dock when that panel is already showing. */
  const togglePanel = (name: PanelName) => {
    setDockFocused(false)
    setThemeOpen(false)
    setPanel((current) => (current === name ? null : name))
  }
  const closePanel = () => {
    setDockFocused(false)
    setPanel(null)
  }
  const openThemePicker = () => {
    setPanel(null)
    setDockFocused(false)
    setThemeOpen(true)
  }

  // Read the stored preference after mount so server and first client render agree.
  useEffect(() => setCombosOn(readCombosPreference()), [])

  /** Signed out, the sample keymap is editable so visitors can try it; pushing needs sign-in. */
  const trying = !sync.user && sync.phase === 'signed-out'
  const canEdit = sync.phase !== 'committing' && (!!sync.source || trying)
  const keyEditTarget = {
    layers: model.layers,
    changedKeys: editor.changedKeys,
    setBinding: editor.setBinding,
  }
  /** Sign in, carrying key edits made while trying the editor over to the loaded repository. */
  const signIn = () => {
    if (trying && editor.dirty) {
      stashKeyEdits(collectKeyEdits(keyEditTarget))
      editor.reset() // Clears the unsaved-changes prompt; the stash holds the edits.
    }
    sync.signIn()
  }
  // Replay stashed edits once the session is known: onto the repository after sign-in, or back
  // onto the sample when sign-in was abandoned. The first render is 'signed-out' before the
  // session check starts, so wait until a check has run.
  const sessionChecked = useRef(false)
  useEffect(() => {
    if (sync.phase === 'loading') sessionChecked.current = true
    if (!sessionChecked.current || !(sync.source || sync.phase === 'signed-out')) return
    const edits = takeKeyEdits()
    if (!edits.length) return
    const { applied, skipped } = replayKeyEdits(keyEditTarget, edits)
    const noun = applied === 1 ? 'key change' : 'key changes'
    const misfit = skipped ? ` ${skipped} did not fit this keymap.` : ''
    setNotice(
      !applied
        ? 'Your earlier key changes did not fit this keymap.'
        : sync.source
          ? `Kept ${applied} ${noun} from before you signed in.${misfit} Review, then commit & push.`
          : `Restored ${applied} ${noun}.${misfit}`,
    )
  }, [sync.phase, sync.source])

  // A bounced sign-in returns with ?auth=not-allowed: show it once, then drop the parameter.
  useEffect(() => {
    const url = new URL(window.location.href)
    if (url.searchParams.get('auth') !== 'not-allowed') return
    setAuthNotice(syncErrorText({ code: 'not-allowed', message: '' }))
    url.searchParams.delete('auth')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])

  // Keep push feedback unobtrusive; leave the current panel in place.
  useEffect(() => {
    if (!sync.lastCommit) return
    setDetailsOpen(false)
    setCommitMessage('')
    setDiscarded(false)
    editorFocusRef.current?.focus()
  }, [sync.lastCommit])

  const tabs = useMemo(() => layerTabsOf(model, issues), [model, issues])
  const legend = useMemo(() => legendContextOf(model), [model])
  const pickerInputs = useMemo(() => pickerInputsOf(model), [model])
  const preferredNames = useMemo(
    () => collectPreferredNames(model.layers.flatMap((layer) => layer.bindings)),
    [model],
  )
  const bindings = model.layers[activeLayer]?.bindings ?? []
  const changed = useMemo(() => editor.changedKeys(activeLayer), [editor, activeLayer])
  const summary = useMemo(() => editor.summary(), [editor, files])
  const diff = useMemo(() => (detailsOpen ? editor.diff() : {}), [editor, detailsOpen, files])

  const openPicker = (key: number) => {
    if (!canEdit) return
    const binding = model.layers[activeLayer]?.bindings[key]
    if (!binding) return
    if (!binding.editable) {
      setNotice(binding.reason ?? 'This binding is opaque and cannot be edited here.')
      return
    }
    const element = document.querySelector<HTMLElement>(`[data-key-index="${key}"]`)
    const box = element?.getBoundingClientRect()
    setNotice(null)
    setPicker({
      layer: activeLayer,
      key,
      anchor: box ? { top: box.top, bottom: box.bottom, left: box.left } : null,
    })
  }

  const commitPicker = (value: BindingValue) => {
    if (!picker) return
    try {
      const text = formatPickerBinding(value)
      if (picker.keys) editor.assignToMany(picker.keys, text)
      else editor.setBinding(picker.layer, picker.key, text)
      setNotice(null)
    } catch (error) {
      setNotice(messageOf(error))
    }
    setPicker(null)
  }

  const jump = (issue: Issue) => {
    const layer = layerOfIssue(model, issue)
    if (layer >= 0) editor.setActiveLayer(layer)
    if (issue.key !== undefined) editor.selectKey(issue.key)
  }

  // Keyboard navigation. Movement actions go through selectKey; the rest are handled here.
  const selectedPosition =
    selectedKey === null ? -1 : layout.keys.findIndex((key) => key.index === selectedKey)
  useBoardNavigation({
    keys: layout.keys,
    selected: selectedPosition,
    enabled: !boardKeysOff,
    onSelect: (position) => {
      const key = layout.keys[position]
      if (key) editor.selectKey(key.index)
    },
    onAction: (action: Action) => {
      if (action === 'edit') {
        if (selectedKey !== null) openPicker(selectedKey)
      } else if (action === 'cancel') {
        if (swapFrom !== null) {
          setSwapFrom(null)
          setNotice(null)
        } else if (selectedKey !== null || editor.selectedKeys.size > 0) {
          editor.selectKey(null)
        }
      } else if (action === 'nextLayer' || action === 'prevLayer') {
        if (layerCount === 0) return
        const step = action === 'nextLayer' ? 1 : -1
        editor.setActiveLayer((activeLayer + step + layerCount) % layerCount)
      } else if (action === 'undo') {
        editor.undo()
      } else if (action === 'redo') {
        editor.redo()
      } else if (action === 'help') {
        togglePanel('shortcuts')
      }
    },
  })

  // ⌘K on a Mac, Ctrl+K elsewhere, opens the command palette from anywhere. Control+K on a Mac
  // is left alone (it is a text-editing key there).
  // Digits 1–9 pick a layer in the arrows and emacs schemes, but only when not typing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (sync.phase === 'committing') return
      if (
        hasPrimaryModifier(event, displayPlatform) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault()
        setPaletteOpen(true)
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (!/^[1-9]$/.test(event.key) || boardKeysOff) return
      if (scheme !== 'arrows' && scheme !== 'emacs') return
      if (!shouldHandleKeydown(event)) return
      const index = Number(event.key) - 1
      if (index >= layerCount) return
      event.preventDefault()
      editor.setActiveLayer(index)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [editor, layerCount, boardKeysOff, scheme, sync.phase, displayPlatform])

  const toggleCombos = () => {
    const next = !combosOn
    setCombosOn(next)
    try {
      window.localStorage.setItem(COMBOS_KEY, String(next))
    } catch {
      /* Storage is blocked; the toggle still works for this visit. */
    }
  }

  const runDraftAction = (action: () => void) => {
    try {
      action()
      setNotice(null)
    } catch (error) {
      setNotice(`Could not update the draft: ${messageOf(error)}`)
    }
  }

  const pickerBinding = picker ? model.layers[picker.layer]?.bindings[picker.key] : undefined
  // The parser stores behaviors without `&` (e.g. `tpf`); the picker works with `&tpf`.
  const rawBehavior = pickerBinding?.behavior ?? 'none'
  const pickerValue: BindingValue = {
    behavior: rawBehavior.startsWith('&') ? rawBehavior : `&${rawBehavior}`,
    params: [...(pickerBinding?.params ?? [])],
  }
  // ZMK hold-taps always take `HOLD TAP` params; the hold is a layer when the first wrapped
  // behavior is a layer behavior such as `&mo`.
  const holdTapInfo = model.behaviors
    .filter((behavior) => behavior.compatible === 'zmk,behavior-hold-tap')
    .map((behavior) => ({
      label: behavior.label ?? behavior.name,
      order: 'hold-tap' as const,
      holdKind: /^&?(mo|to|tog|sl)$/.test(behavior.bindings[0]?.text ?? '')
        ? ('layer' as const)
        : ('key' as const),
    }))
  const changeCount = editor.dirty ? Math.max(1, summary.length) : 0
  const busy = sync.phase === 'committing'
  const canPush =
    !!sync.user && !!sync.source && sync.phase === 'ready' && sync.access?.canPush === true
  const pushChanges = () => {
    if (!canPush || !editor.dirty || busy) return
    const paths = Object.keys(editor.diff()).filter((path) => path in editor.files)
    setPicker(null)
    setKeyMenu(null)
    setLayerDialog(null)
    setPaletteOpen(false)
    void sync.commit({
      message: commitMessage.trim() || defaultCommitMessage(summary),
      changedFiles: Object.fromEntries(paths.map((path) => [path, editor.files[path]])),
    })
  }
  const discardChanges = () => {
    if (busy) return
    editor.reset()
    setDiscarded(true)
    setDetailsOpen(false)
    setCommitMessage('')
    editorFocusRef.current?.focus()
  }
  const restoreHistory = (sha: string) => {
    if (editor.dirty || !canPush) return
    setDiscarded(false)
    void sync.restore(sha)
  }

  // Background re-checks replace the access object; a dismissed access problem stays dismissed
  // until its message changes.
  const accessKey = sync.access?.message ? `access:${sync.access.message}` : null
  const operationError = sync.error !== dismissedError ? sync.error : null
  const accessError = sync.accessError !== dismissedError ? sync.accessError : null
  const accessMessage = accessKey !== dismissedError ? sync.access?.message : null
  const accessExplainsError =
    (operationError?.code === 'forbidden' || operationError?.code === 'not-found') &&
    sync.access?.canPush === false &&
    accessMessage
  const syncError = operationError ?? accessError
  const errorText = syncError
    ? accessExplainsError || syncErrorText(syncError)
    : (authNotice ?? accessMessage ?? null)
  // "Builds hidden" doesn't block editing or pushing, so it reads as information, not an error.
  const errorTone =
    !syncError && !authNotice && sync.access?.reason === 'actions-readonly' ? 'info' : 'error'
  const dismissError = () => {
    setDismissedError(syncError ?? accessKey)
    setAuthNotice(null)
  }
  const retryFromError = () => {
    setAuthNotice(null)
    if (syncError?.code === 'not-signed-in') signIn()
    else if (sync.user) void sync.recheckAccess(true)
    else void sync.reload()
  }

  // Batch edits. Copy, paste, cut and clear act on the selection; the dialogs ask for the rest.
  const selection = () => [...editor.selectedKeys].sort((first, second) => first - second)
  const singleKey = () => {
    const keys = selection()
    return keys.length === 1 ? keys[0] : null
  }
  const runBatch = (action: () => void) => {
    setNotice(null)
    try {
      action()
    } catch (error) {
      setNotice(messageOf(error))
    }
  }
  const copySelection = () => {
    const keys = selection()
    if (keys.length > 0) runBatch(() => editor.copyBindings(keys))
  }
  const pasteAtSelection = () => {
    const anchor = editor.selectedKey
    if (anchor === null || editor.clipboard.length === 0) return
    runBatch(() => {
      const { skipped } = editor.pasteBindings(anchor)
      if (skipped.length > 0)
        setNotice(
          `Skipped ${skipped.length} ${skipped.length === 1 ? 'key' : 'keys'} not on the board.`,
        )
    })
  }
  const cutSelection = () => {
    const keys = selection()
    if (keys.length > 0)
      runBatch(() => {
        editor.copyBindings(keys)
        editor.clearKeys(keys)
      })
  }
  const clearSelectedKeys = () => {
    const keys = selection()
    if (keys.length > 0) runBatch(() => editor.clearKeys(keys))
  }
  const swapSelected = () => {
    const keys = selection()
    if (keys.length === 2) runBatch(() => editor.swapKeys(keys[0], keys[1]))
  }
  const openSwapLayers = () => {
    const key = singleKey()
    if (key !== null) setLayerDialog({ kind: 'swap-layers', key })
  }
  const openCopyLayer = () => setLayerDialog({ kind: 'copy', index: activeLayer })
  const openAssign = () => {
    const keys = selection()
    const anchor = editor.selectedKey ?? keys[0]
    if (anchor === undefined) return
    const element = document.querySelector<HTMLElement>(`[data-key-index="${anchor}"]`)
    const box = element?.getBoundingClientRect()
    setNotice(null)
    setPicker({
      layer: activeLayer,
      key: anchor,
      keys,
      anchor: box ? { top: box.top, bottom: box.bottom, left: box.left } : null,
    })
  }
  const beginSwap = (key: number) => {
    setSwapFrom(key)
    setNotice(`Click a key to swap with key ${key}.`)
  }

  /** A key click on the board: the second half of a pending swap, or a selection change. */
  const selectFromBoard = (index: number, modifier?: SelectModifier) => {
    if (swapFrom !== null) {
      setSwapFrom(null)
      if (index === swapFrom) {
        setNotice(null)
        return
      }
      runBatch(() => {
        editor.swapKeys(swapFrom, index)
        editor.selectKey(index)
      })
      return
    }
    if (modifier === 'range') editor.selectRange(index)
    else if (modifier === 'toggle') editor.toggleKey(index)
    else editor.selectKey(index)
  }

  /** Right-click on a key: a key outside the selection becomes the selection first. */
  const openKeyMenu = (index: number, pointerX: number, pointerY: number) => {
    if (!editor.selectedKeys.has(index)) editor.selectKey(index)
    setKeyMenu({ x: pointerX, y: pointerY })
  }

  const runBoardCommand = (command: BatchCommand) => {
    if (command === 'edit.copy') copySelection()
    else if (command === 'edit.paste') pasteAtSelection()
    else if (command === 'edit.cut') cutSelection()
    else clearSelectedKeys()
  }

  const commands = buildCommands({
    layers: tabs.map(({ index, name }) => ({ index, name })),
    activeLayer,
    setActiveLayer: editor.setActiveLayer,
    addLayer: () => canEdit && setLayerDialog({ kind: 'add' }),
    renameLayer: (index) => canEdit && setLayerDialog({ kind: 'rename', index }),
    moveLayer: (index, to) => canEdit && runLayerAction(() => editor.moveLayer(index, to)),
    deleteLayer: (index) =>
      canEdit &&
      runLayerAction(
        () =>
          setLayerDialog({
            kind: 'delete',
            index,
            references: editor.layerReferences(index),
          }),
        false,
      ),
    canUndo: canEdit && editor.canUndo,
    canRedo: canEdit && editor.canRedo,
    undo: editor.undo,
    redo: editor.redo,
    dirty: editor.dirty,
    reviewChanges: () => setDetailsOpen((current) => !current),
    discardChanges,
    combosShown: combosOn,
    toggleCombos,
    openBehaviors: () => togglePanel('behaviors'),
    openThemePicker,
    openExport: () => togglePanel('export'),
    themeMode: theme.preference.mode,
    setThemeMode: (mode) => theme.setPreference({ ...theme.preference, mode }),
    openSettings: () => togglePanel('settings'),
    openHelp: () => togglePanel('shortcuts'),
    scheme,
    setScheme: (next) => updateNavigation({ scheme: next }),
    arrowsAlwaysOn,
    setArrowsAlwaysOn: (on) => updateNavigation({ arrowsAlwaysOn: on }),
    wrap,
    setWrap: (on) => updateNavigation({ wrap: on }),
    platform: settings.platform,
    setPlatform,
    displayPlatform,
    signIn: !sync.user ? signIn : undefined,
    reload: sync.user ? sync.reload : undefined,
    signOut: sync.user ? sync.signOut : undefined,
    commit: canPush ? pushChanges : undefined,
    openBuild: sync.user && sync.source ? () => togglePanel('build') : undefined,
    batch: canEdit
      ? {
          selectedCount: editor.selectedKeys.size,
          canPaste: editor.clipboard.length > 0,
          copy: copySelection,
          paste: pasteAtSelection,
          cut: cutSelection,
          clear: clearSelectedKeys,
          swap: swapSelected,
          swapAcrossLayers: openSwapLayers,
          assign: openAssign,
          copyLayer: openCopyLayer,
        }
      : undefined,
  })

  const shortcutOf = (letter: string) =>
    displayPlatform === 'mac' ? `⌘${letter}` : `Ctrl+${letter}`
  const single = singleKey()
  const keyMenuItems: ContextMenuItem[] = [
    {
      key: 'copy',
      label: 'Copy',
      shortcut: shortcutOf('C'),
      disabled: editor.selectedKeys.size === 0,
      run: copySelection,
    },
    {
      key: 'paste',
      label: 'Paste',
      shortcut: shortcutOf('V'),
      disabled: editor.clipboard.length === 0 || editor.selectedKey === null,
      run: pasteAtSelection,
    },
    {
      key: 'cut',
      label: 'Cut',
      shortcut: shortcutOf('X'),
      disabled: editor.selectedKeys.size === 0,
      run: cutSelection,
    },
    {
      key: 'clear',
      label: 'Clear',
      shortcut: displayPlatform === 'mac' ? '⌫' : 'Del',
      disabled: editor.selectedKeys.size === 0,
      run: clearSelectedKeys,
    },
    {
      key: 'swap',
      label: 'Swap with…',
      disabled: single === null,
      run: () => {
        if (single !== null) beginSwap(single)
      },
    },
    {
      key: 'swap-layers',
      label: 'Swap with layer…',
      disabled: single === null,
      run: openSwapLayers,
    },
    {
      key: 'assign',
      label: 'Assign to selected…',
      disabled: editor.selectedKeys.size === 0,
      run: openAssign,
    },
  ]

  return (
    <div className="grid h-dvh w-full min-w-0 grid-rows-[var(--app-header-height)_minmax(0,1fr)] overflow-hidden bg-canvas text-primary">
      <header
        inert={busy}
        className="relative z-10 grid min-w-0 items-center gap-x-4 border-b border-subtle px-5 lg:grid-cols-[auto_minmax(0,1fr)_auto] sm:max-lg:grid-cols-[minmax(0,1fr)_auto] sm:max-lg:grid-rows-[1fr_32px] max-sm:grid-cols-[minmax(0,1fr)] max-sm:grid-rows-[40px_32px_1fr] max-sm:px-4"
      >
        <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-2.5 max-sm:gap-2">
          <span aria-hidden="true" className="flex h-4 shrink-0 items-end gap-[2px]">
            <span className="h-2 w-[3px]" style={{ background: 'var(--layer-1)' }} />
            <span className="h-3 w-[3px]" style={{ background: 'var(--layer-2)' }} />
            <span className="h-4 w-[3px]" style={{ background: 'var(--layer-3)' }} />
            <span className="h-3 w-[3px]" style={{ background: 'var(--layer-4)' }} />
          </span>
          <span className="shrink-0 text-base font-semibold tracking-tight">adv360</span>
          {profileContext.profiles.length > 1 ? (
            <ProfileSelect
              profiles={profileContext.profiles}
              activeProfile={activeProfile}
              setActiveProfile={profileContext.setActiveProfile}
              status={sync.phase === 'loading' ? `Loading ${activeProfile.name}…` : null}
            />
          ) : (
            <span
              className="min-w-0 max-w-56 truncate text-[13px] text-secondary"
              title={profile.name}
            >
              {profile.name}
            </span>
          )}
          <span
            aria-label={`Branch ${sync.source?.branch ?? activeProfile.branch}${sync.source ? ` at ${sync.source.headSha}` : ''}`}
            className="min-w-0 max-w-36 truncate font-mono text-[11px] text-muted max-sm:hidden"
            title={
              sync.source ? `${sync.source.branch} @ ${sync.source.headSha}` : activeProfile.branch
            }
          >
            {sync.source
              ? `${sync.source.branch} @ ${sync.source.headSha.slice(0, 7)}`
              : activeProfile.branch}
          </span>
          {sync.user || sync.phase !== 'loading' ? (
            <div className="min-w-0 shrink-0 max-sm:ml-auto">
              {sync.user ? (
                <AccountMenu user={sync.user} onReload={sync.reload} onSignOut={sync.signOut} />
              ) : (
                <SignInButton onSignIn={signIn} />
              )}
            </div>
          ) : null}
        </div>
        <SyncHeader
          phase={sync.phase}
          user={sync.user}
          source={sync.source}
          errorText={errorText}
          errorTone={errorTone}
          checking={sync.checkingAccess}
          accessUrl={
            syncError?.code === 'forbidden' || syncError?.code === 'not-found' || accessMessage
              ? (sync.access?.settingsUrl ??
                `https://github.com/${activeProfile.repo.owner}/${activeProfile.repo.name}/settings/installations`)
              : null
          }
          diagnostic={syncError?.message}
          onRetry={syncError || accessMessage ? retryFromError : null}
          remoteSha={sync.remoteSha}
          onApplyRemote={() => {
            if (editor.dirty) editor.reset()
            sync.applyRemote()
          }}
          onDismiss={dismissError}
          className="col-start-1 row-start-2 sm:max-lg:col-span-2 lg:col-start-2 lg:row-start-1"
        />
        <div className="col-start-1 row-start-3 flex min-w-0 items-center gap-3 whitespace-nowrap max-sm:gap-2 sm:col-start-2 sm:row-start-1 sm:justify-end lg:col-start-3">
          <button
            type="button"
            aria-label="Open command palette"
            onClick={() => setPaletteOpen(true)}
            className="shrink-0 border border-subtle px-2 py-1 font-mono text-xs text-muted hover:bg-hover"
          >
            {displayPlatform === 'mac' ? '⌘K' : 'Ctrl K'}
          </button>
          <button
            type="button"
            onClick={openThemePicker}
            title={theme.active.name}
            aria-label={`Theme: ${theme.active.name}`}
            className="inline-flex max-w-32 items-center border-b border-transparent px-1 py-1 text-[13px] hover:text-primary max-sm:size-7 max-sm:justify-center"
          >
            <span className="truncate max-sm:hidden">{theme.active.name}</span>
            <span
              aria-hidden="true"
              className="hidden size-2.5 shrink-0 border border-subtle max-sm:block"
              style={{ background: 'var(--accent-primary)' }}
            />
          </button>
          <button
            type="button"
            aria-pressed={panel === 'behaviors'}
            onClick={() => togglePanel('behaviors')}
            className={navButton(panel === 'behaviors')}
          >
            Behaviors
          </button>
          <button
            type="button"
            aria-pressed={combosOn}
            onClick={toggleCombos}
            className={`px-1 py-1 text-[13px] hover:text-primary ${combosOn ? 'text-primary' : 'text-muted'}`}
          >
            Combos
          </button>
          <button
            type="button"
            aria-pressed={panel === 'settings'}
            onClick={() => togglePanel('settings')}
            className={navButton(panel === 'settings')}
          >
            Settings
          </button>
        </div>
      </header>

      <div className="shell-layer relative flex min-h-0 min-w-0 max-md:flex-col">
        {sync.source ? <ProblemsPanel issues={issues} onJump={jump} /> : null}
        <div className="shell-layer relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-auto">
            <main
              ref={editorFocusRef}
              tabIndex={-1}
              inert={busy}
              className="mx-auto flex h-full min-h-0 w-full min-w-0 max-w-[1440px] flex-col px-5 max-sm:h-auto max-sm:min-h-full max-sm:px-4"
            >
              {editor.staleDraft ? (
                <div
                  role="alert"
                  className="my-3 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-l-2 border-accent-primary py-1 pl-3 text-sm"
                >
                  <p className="mr-auto text-secondary">
                    A saved draft from an earlier version of this keymap was found.
                  </p>
                  <button
                    type="button"
                    onClick={() => runDraftAction(editor.restoreDraft)}
                    className="border border-subtle px-2.5 py-1 hover:bg-hover"
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    onClick={() => runDraftAction(editor.discardDraft)}
                    className="px-2.5 py-1 text-secondary hover:bg-hover"
                  >
                    Discard
                  </button>
                </div>
              ) : null}

              {!sync.user && sync.phase !== 'loading' ? (
                <section
                  aria-label="About this editor"
                  className="mx-auto mt-8 flex w-full max-w-xl shrink-0 flex-col items-center gap-2 text-center max-sm:mt-6"
                >
                  <h1 className="text-xl font-semibold tracking-tight text-balance text-primary max-sm:text-lg">
                    A visual keymap editor for the Kinesis Advantage360 Pro
                  </h1>
                  <p className="text-sm leading-relaxed text-pretty text-secondary">
                    Double-click any key to remap it, or explore layers, combos and macros. Nothing
                    is saved until you sign in with GitHub: your changes carry over, and you push
                    them to your own config repo, where GitHub Actions builds the firmware.
                  </p>
                  <button
                    type="button"
                    onClick={signIn}
                    className="mt-2 inline-flex items-center gap-2 border border-accent-primary px-4 py-1.5 text-sm font-medium text-primary hover:bg-hover"
                  >
                    <GitHubMark />
                    Sign in with GitHub
                  </button>
                </section>
              ) : null}

              <>
                <div className="mt-3 flex w-full min-w-0 shrink-0 justify-center">
                  <LayerTabs
                    layers={tabs}
                    active={activeLayer}
                    onChange={editor.setActiveLayer}
                    onAdd={canEdit ? () => setLayerDialog({ kind: 'add' }) : undefined}
                    onRename={
                      canEdit ? (index) => setLayerDialog({ kind: 'rename', index }) : undefined
                    }
                    onMove={
                      canEdit
                        ? (index, to) => runLayerAction(() => editor.moveLayer(index, to))
                        : undefined
                    }
                    onDelete={
                      canEdit
                        ? (index) =>
                            runLayerAction(
                              () =>
                                setLayerDialog({
                                  kind: 'delete',
                                  index,
                                  references: editor.layerReferences(index),
                                }),
                              false,
                            )
                        : undefined
                    }
                    onCopy={
                      canEdit ? (index) => setLayerDialog({ kind: 'copy', index }) : undefined
                    }
                  />
                </div>

                <section
                  aria-label="Keyboard"
                  className="mt-2 flex w-full min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden max-sm:flex-none max-sm:overflow-x-hidden"
                  onPointerDown={(event) => {
                    // A press on the empty board, not on a key, drops the selection.
                    if ((event.target as HTMLElement).closest('[data-key-index]')) return
                    if (selectedKey !== null || editor.selectedKeys.size > 0)
                      editor.clearSelection()
                  }}
                >
                  <Board
                    layout={layout}
                    bindings={bindings}
                    legendContext={legend}
                    selectedKey={selectedKey}
                    selectedKeys={editor.selectedKeys}
                    changedKeys={changed}
                    combos={model.combos}
                    layerAccent={layerAccentOf(activeLayer)}
                    layerIndex={activeLayer}
                    showCombos={combosOn}
                    issueKeys={issueKeysFor(issues, activeLayer, (issue) =>
                      layerOfIssue(model, issue),
                    )}
                    onSelectKey={selectFromBoard}
                    onActivateKey={canEdit ? openPicker : undefined}
                    onKeyContextMenu={canEdit ? openKeyMenu : undefined}
                    onBatchCommand={canEdit ? runBoardCommand : undefined}
                    platform={displayPlatform}
                  />
                </section>
              </>

              {/* Always mounted: screen readers announce changes to a live region that exists. */}
              <p
                role="status"
                className="min-h-5 shrink-0 truncate py-1 text-[12px] text-secondary"
                title={notice ?? undefined}
              >
                {notice}
              </p>
            </main>
          </div>
          {detailsOpen ? (
            <ChangesDetails
              diff={diff}
              summary={summary}
              message={commitMessage || defaultCommitMessage(summary)}
              onMessage={setCommitMessage}
              branch={
                sync.source?.branch.startsWith('editor/')
                  ? sync.source.branch
                  : `New editor branch · ${activeProfile.branch} stays untouched`
              }
            />
          ) : null}
          <ChangesBar
            count={changeCount}
            busy={busy}
            signedIn={!!sync.user}
            canPush={canPush}
            detailsOpen={detailsOpen}
            onCommit={pushChanges}
            onDiscard={discardChanges}
            onDetails={() => setDetailsOpen((value) => !value)}
            onSignIn={signIn}
          />
          <SyncFeedback
            message={
              discarded
                ? !editor.dirty
                  ? 'Discarded'
                  : null
                : sync.lastCommit
                  ? `Pushed ${sync.lastCommit.commitSha.slice(0, 7)}`
                  : null
            }
            actionLabel={discarded ? 'Restore' : 'Undo'}
            onAction={
              discarded && editor.canUndo
                ? () => {
                    editor.undo()
                    setDiscarded(false)
                  }
                : !discarded && sync.undoSha
                  ? () => restoreHistory(sync.undoSha!)
                  : undefined
            }
            disabled={(!discarded && !canPush) || busy || editor.dirty}
          />
        </div>

        <div
          inert={busy}
          className="contents"
          onFocus={() => setDockFocused(true)}
          onBlur={(event) => setDockFocused(focusStaysInside(event))}
        >
          <BehaviorsDrawer open={panel === 'behaviors'} onClose={closePanel} />
          {panel === 'build' ? (
            <SidePanel title="Build & history" stacked onClose={closePanel}>
              <BuildPanel
                history={sync.history}
                historyLoading={sync.historyLoading}
                historyError={sync.historyError ? syncErrorText(sync.historyError) : null}
                onRefreshHistory={sync.refreshHistory}
                onRestore={restoreHistory}
                restoreDisabled={editor.dirty || !canPush}
                currentSha={sync.source?.headSha}
                buildError={
                  sync.buildError
                    ? sync.buildError.code === 'forbidden'
                      ? 'GitHub denied build access. Grant the App Actions: read and accept the installation update.'
                      : syncErrorText(sync.buildError)
                    : sync.access?.canReadBuilds === false
                      ? sync.access.message
                      : null
                }
                accessUrl={
                  sync.access?.settingsUrl ??
                  `https://github.com/${activeProfile.repo.owner}/${activeProfile.repo.name}/settings/installations`
                }
                commit={sync.lastCommit}
                build={sync.build}
                buildTimedOut={sync.buildTimedOut}
                onRepoll={sync.repollBuild}
              />
            </SidePanel>
          ) : null}
          {panel === 'settings' ? (
            <SettingsDialog
              platform={settings.platform}
              onPlatform={setPlatform}
              onClose={closePanel}
            />
          ) : null}
          {panel === 'export' ? (
            <ExportDialog
              model={model}
              layout={layout}
              tokens={theme.tokens}
              layers={tabs.map(({ index, name }) => ({ index, name }))}
              onClose={closePanel}
            />
          ) : null}
          {panel === 'shortcuts' ? (
            <CheatSheet
              scheme={scheme}
              custom={custom}
              arrowsAlwaysOn={arrowsAlwaysOn}
              platform={displayPlatform}
              onClose={closePanel}
            />
          ) : null}
        </div>

        {picker ? (
          <PickerPopover
            key={`${picker.layer}:${picker.key}`}
            anchor={picker.anchor}
            sheet={narrow}
            onClose={() => setPicker(null)}
          >
            <BindingPicker
              value={pickerValue}
              layers={pickerInputs.layers}
              macros={pickerInputs.macros}
              holdTaps={pickerInputs.holdTaps}
              holdTapInfo={holdTapInfo}
              userKeycodes={model.userKeycodes}
              preferredNames={preferredNames}
              platform={settings.platform}
              onChange={commitPicker}
              onClose={() => setPicker(null)}
            />
          </PickerPopover>
        ) : null}

        <CommandPalette
          open={paletteOpen}
          commands={commands}
          onClose={() => setPaletteOpen(false)}
        />

        <ThemePicker open={themeOpen} onClose={() => setThemeOpen(false)} />

        {layerDialog?.kind === 'add' ? (
          <AddLayerDialog
            layers={tabs.map(({ index, name }) => ({ index, name }))}
            onCreate={(input) => runLayerAction(() => editor.addLayer(input))}
            onClose={() => setLayerDialog(null)}
          />
        ) : null}
        {layerDialog?.kind === 'rename' ? (
          <RenameLayerDialog
            name={tabs[layerDialog.index]?.name ?? ''}
            onRename={(label) => runLayerAction(() => editor.renameLayer(layerDialog.index, label))}
            onClose={() => setLayerDialog(null)}
          />
        ) : null}
        {layerDialog?.kind === 'delete' ? (
          <DeleteLayerDialog
            name={tabs[layerDialog.index]?.name ?? ''}
            references={layerDialog.references}
            layerNames={tabs.map((tab) => tab.name)}
            onDelete={() => runLayerAction(() => editor.removeLayer(layerDialog.index))}
            onClose={() => setLayerDialog(null)}
          />
        ) : null}

        {keyMenu ? (
          <ContextMenu
            label="Key actions"
            x={keyMenu.x}
            y={keyMenu.y}
            items={keyMenuItems}
            onClose={() => setKeyMenu(null)}
          />
        ) : null}
        {layerDialog?.kind === 'copy' ? (
          <CopyLayerDialog
            source={{ index: layerDialog.index, name: tabs[layerDialog.index]?.name ?? '' }}
            layers={tabs.map(({ index, name }) => ({ index, name }))}
            onCopy={(target) => runLayerAction(() => editor.copyLayer(layerDialog.index, target))}
            onClose={() => setLayerDialog(null)}
          />
        ) : null}
        {layerDialog?.kind === 'swap-layers' ? (
          <SwapLayerDialog
            keyIndex={layerDialog.key}
            source={{ index: activeLayer, name: tabs[activeLayer]?.name ?? '' }}
            targets={tabs
              .filter(({ index }) => index !== activeLayer)
              .map(({ index, name }) => ({ index, name }))}
            onSwap={(target) =>
              runLayerAction(() =>
                editor.swapKeysAcrossLayers(layerDialog.key, activeLayer, target),
              )
            }
            onClose={() => setLayerDialog(null)}
          />
        ) : null}
      </div>
    </div>
  )
}
