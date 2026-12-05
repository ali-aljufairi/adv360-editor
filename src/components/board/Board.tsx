import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { Keycap } from '../keycap/Keycap'
import { batchShortcut } from '../../lib/commands/shortcuts'
import { hasPrimaryModifier, type ResolvedPlatform } from '../../lib/keycodes/platform'
import { describeBinding, type DescribeContext } from '../../lib/legend/describe'
import type { PhysicalLayout } from '../../lib/layout'
import type { Binding, Combo, PhysicalKey } from '../../lib/zmk/types'
import { comboTag, layerAccentOf, layerTargetOf, legendText } from './bindings'
import {
  arcPath,
  boardBounds,
  comboSegments,
  keyBox,
  keyCenter,
  keyExtent,
  tiltLayoutHalves,
  type Point,
} from './geometry'
import {
  labelText,
  labelVariants,
  placeLabels,
  type LabelPlacement,
  type LabelRequest,
} from './labels'
import type { KeyIssue, Severity } from '../panels/issues'

/** Quiet marker drawn on a keycap, one colour per severity. */
const ISSUE_COLOR: Record<Severity, string> = {
  error: 'var(--status-error)',
  warning: 'var(--status-warning)',
  info: 'var(--status-info)',
}

/** Batch commands the board forwards from the keyboard. */
export type BatchCommand = 'edit.copy' | 'edit.paste' | 'edit.cut' | 'edit.clear'

/** Modifier that turns a key click into a range or toggle selection. */
export type SelectModifier = 'range' | 'toggle'

/** Props for the physical keyboard board. */
export interface BoardProps {
  layout: PhysicalLayout
  /** Bindings of the active layer, indexed by physical key index. */
  bindings: Binding[]
  /** Layer names and macro labels used to describe bindings. */
  legendContext: DescribeContext
  selectedKey: number | null
  /** Every selected key, including the anchor. Keys in it show the selection ring. */
  selectedKeys?: ReadonlySet<number>
  /** Keys whose binding differs from the saved keymap on this layer. */
  changedKeys: Set<number>
  /** Combos drawn as arcs. Combos not active on the shown layer are dimmed. */
  combos: Combo[]
  /** Accent slot of the active layer, 1–4 for `var(--layer-N)`. */
  layerAccent: 1 | 2 | 3 | 4
  /** Layer number on screen. Defaults to `layerAccent - 1`; pass it when layers exceed four. */
  layerIndex?: number
  /** Draw combo arcs and their labels. Defaults to true. */
  showCombos?: boolean
  /**
   * Problems on the shown layer, keyed by physical key index. Each key gets a thin marker in its
   * most serious colour, and its problem messages go in the key's tooltip.
   */
  issueKeys?: ReadonlyMap<number, KeyIssue>

  /** Click on a key. Shift extends a range, Cmd/Ctrl toggles it, and a plain click replaces. */
  onSelectKey(index: number, modifier?: SelectModifier): void
  /** Double-click or Enter on a key: open the binding picker. */
  onActivateKey?(index: number): void
  /** Right-click, the context-menu key or Shift+F10 on a key. Coordinates are viewport pixels. */
  onKeyContextMenu?(index: number, x: number, y: number): void
  /** Copy, paste, cut or clear from the keyboard, while the board owns focus. */
  onBatchCommand?(command: BatchCommand): void
  /** Which modifier is primary (Command on a Mac, Control elsewhere); either when absent. */
  platform?: ResolvedPlatform
}

/**
 * Shift wins over Cmd/Ctrl, so Shift+Cmd+click extends a range. Toggling uses Command on a Mac
 * and Control elsewhere; with no platform, either.
 */
function modifierOf(
  event: MouseEvent<HTMLElement> | undefined,
  platform: ResolvedPlatform | undefined,
): SelectModifier | undefined {
  if (!event) return undefined
  if (event.shiftKey) return 'range'
  const primary = platform ? hasPrimaryModifier(event, platform) : event.metaKey || event.ctrlKey
  return primary ? 'toggle' : undefined
}

/** True for controls that own their own keyboard editing. */
function isEditable(target: EventTarget): boolean {
  const element = target as HTMLElement
  return (
    element.isContentEditable ||
    element.tagName === 'INPUT' ||
    element.tagName === 'TEXTAREA' ||
    element.tagName === 'SELECT'
  )
}

/** Gap between neighbouring keycaps, in key units. */
const KEY_INSET = 0.06
/** Pixels per key unit before the first measurement, so server rendering has a size. */
const DEFAULT_UNIT = 44
/** Largest pixels per key unit, so a wide desktop does not blow the board up. */
const MAX_UNIT = 72
const ARC_STROKE = 0.075
const EMPTY_SELECTION: ReadonlySet<number> = new Set()
const EMPTY_ISSUES: ReadonlyMap<number, KeyIssue> = new Map()
const MOBILE_HALF_GAP = 0.7

interface ComboDrawing {
  key: string
  paths: string[]
  anchor: Point
  label: string
  note?: string
  studio: boolean
  active: boolean
  curve?: { from: Point; control: Point; to: Point }
}

/**
 * Stack the two keyboard halves on narrow screens so key legends and tap targets stay usable.
 * Every key keeps its physical index; only its display coordinates and rotation pivot move.
 */
function stackLayoutHalves(layout: PhysicalLayout): PhysicalLayout {
  const bounds = boardBounds(layout.keys)
  const splitX = (bounds.minX + bounds.maxX) / 2
  const left = layout.keys.filter((key) => keyCenter(key).x < splitX)
  const right = layout.keys.filter((key) => keyCenter(key).x >= splitX)
  if (left.length === 0 || right.length === 0) return layout

  const leftBounds = boardBounds(left)
  const rightBounds = boardBounds(right)
  const move = (
    keys: PhysicalKey[],
    halfBounds: ReturnType<typeof boardBounds>,
    top: number,
    displayHalf: 'left' | 'right',
  ) =>
    keys.map((key) => {
      const dx = -halfBounds.minX
      const dy = top - halfBounds.minY
      const rx = Number(key.rx)
      const ry = Number(key.ry)
      return {
        ...key,
        x: key.x + dx,
        y: key.y + dy,
        rx: (Number.isFinite(rx) ? rx : 0) + dx,
        ry: (Number.isFinite(ry) ? ry : 0) + dy,
        displayHalf,
      }
    })

  return {
    ...layout,
    keys: [
      ...move(left, leftBounds, 0, 'left'),
      ...move(right, rightBounds, leftBounds.height + MOBILE_HALF_GAP, 'right'),
    ],
  }
}

function drawCombos(
  combos: Combo[],
  keys: Map<number, PhysicalKey>,
  ctx: DescribeContext,
  layerIndex: number,
): ComboDrawing[] {
  const drawings: ComboDrawing[] = []
  combos.forEach((combo, position) => {
    const comboKeys = combo.keyPositions
      .map((index) => keys.get(index))
      .filter((key): key is PhysicalKey => key !== undefined)
    const centers = comboKeys.map(keyCenter)
    if (centers.length === 0) return
    const { label, note, studio } = comboTag(combo, ctx)
    const segments = comboSegments(centers)
      .filter((_, index) => {
        const from = comboKeys[index]
        const to = comboKeys[index + 1]
        return !from?.displayHalf || !to?.displayHalf || from.displayHalf === to.displayHalf
      })
      .map(([from, to]) => ({ from, to, arc: arcPath(from, to) }))
    const arcs = segments.map(({ arc }) => arc)
    const peak = arcs.length
      ? arcs[Math.floor((arcs.length - 1) / 2)].peak
      : {
          x: centers.reduce((sum, point) => sum + point.x, 0) / centers.length,
          y: centers.reduce((sum, point) => sum + point.y, 0) / centers.length - 0.8,
        }
    drawings.push({
      key: `${combo.name}-${position}`,
      paths: arcs.map((arc) => arc.d),
      anchor: peak,
      label,
      note,
      studio,
      active: !combo.layers || combo.layers.includes(layerIndex),
      curve: segments.length
        ? {
            from: segments[Math.floor((segments.length - 1) / 2)].from,
            control: arcs[Math.floor((arcs.length - 1) / 2)].control,
            to: segments[Math.floor((segments.length - 1) / 2)].to,
          }
        : undefined,
    })
  })
  return drawings
}

/**
 * Physical keyboard drawn from layout geometry. Keys are absolutely positioned and rotated
 * around their pivot; the whole board scales to the width of its container.
 */
export function Board({
  layout,
  bindings,
  legendContext,
  selectedKey,
  selectedKeys = EMPTY_SELECTION,
  changedKeys,
  combos,
  layerAccent,
  layerIndex: layerIndexProp,
  showCombos = true,
  issueKeys = EMPTY_ISSUES,
  onSelectKey,
  onActivateKey,
  platform,
  onKeyContextMenu,
  onBatchCommand,
}: BoardProps) {
  const frame = useRef<HTMLDivElement>(null)
  const [frameWidth, setFrameWidth] = useState(0)
  const [frameHeight, setFrameHeight] = useState(0)

  useEffect(() => {
    const element = frame.current
    if (!element) return
    setFrameWidth(element.clientWidth)
    setFrameHeight(element.clientHeight)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) {
        setFrameWidth(entry.contentRect.width)
        setFrameHeight(entry.contentRect.height)
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const displayLayout = useMemo(() => {
    if (frameWidth > 0 && frameWidth < 500) return stackLayoutHalves(layout)
    return { ...layout, keys: tiltLayoutHalves(layout.keys) }
  }, [frameWidth, layout])
  const bounds = useMemo(() => boardBounds(displayLayout.keys), [displayLayout.keys])
  const unit =
    frameWidth > 0 && bounds.width > 0
      ? Math.min(
          MAX_UNIT,
          frameWidth / bounds.width,
          frameWidth >= 500 && frameHeight > 0 ? frameHeight / bounds.height : MAX_UNIT,
        )
      : DEFAULT_UNIT
  const layerIndex = layerIndexProp ?? layerAccent - 1
  const layerName = legendContext.layerNames?.[layerIndex] ?? `Layer ${layerIndex}`
  const accentVar = `var(--layer-${layerAccent})`

  const keysByIndex = useMemo(
    () => new Map(displayLayout.keys.map((key) => [key.index, key])),
    [displayLayout.keys],
  )
  const drawings = useMemo(
    () => (showCombos ? drawCombos(combos, keysByIndex, legendContext, layerIndex) : []),
    [showCombos, combos, keysByIndex, legendContext, layerIndex],
  )
  const keyRects = useMemo(() => displayLayout.keys.map(keyExtent), [displayLayout.keys])
  // Label spots depend on the pixel unit, because label boxes have pixel padding and font sizes.
  const placements = useMemo(() => {
    const requests: LabelRequest[] = drawings.map((drawing) => ({
      id: drawing.key,
      anchor: drawing.anchor,
      curve: drawing.curve,
      variants: labelVariants(drawing, unit),
    }))
    const byId = new Map<string, LabelPlacement>()
    for (const placement of placeLabels(requests, keyRects, bounds)) {
      byId.set(placement.id, placement)
    }
    return byId
  }, [drawings, keyRects, bounds, unit])

  const boardStyle = {
    width: bounds.width * unit,
    height: bounds.height * unit,
    '--keycap-unit': `${unit}px`,
  } as CSSProperties

  /** Copy, paste, cut and clear, plus Delete/Backspace to clear, while the board has focus. */
  const onBoardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onBatchCommand || isEditable(event.target)) return
    const boardFocused = event.currentTarget.contains(document.activeElement)
    const plainDelete =
      (event.key === 'Delete' || event.key === 'Backspace') &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey
    const command =
      batchShortcut(event, boardFocused, platform) ?? (plainDelete ? 'edit.clear' : null)
    if (!command) return
    event.preventDefault()
    onBatchCommand(command)
  }

  return (
    <div
      ref={frame}
      className={`flex h-full min-h-0 w-full min-w-0 justify-center ${frameWidth > 0 && frameWidth < 500 ? 'items-start' : 'items-center'}`}
    >
      <div
        role="group"
        aria-label={`Keyboard, ${layerName}`}
        className="relative mx-auto"
        style={boardStyle}
        onKeyDown={onBoardKeyDown}
      >
        {displayLayout.keys.map((key) => {
          const binding = bindings[key.index]
          if (!binding) return null
          const legend = describeBinding(binding, legendContext)
          const box = keyBox(key, KEY_INSET)
          const target = layerTargetOf(binding, legendContext.layerNames)
          const layerMarker =
            target === undefined ? undefined : `var(--layer-${layerAccentOf(target)})`
          const changed = changedKeys.has(key.index)
          const issue = issueKeys.get(key.index)
          const editHint =
            onActivateKey && binding?.editable ? 'Double-click or press Enter to edit' : null
          const title = [legendText(legend), ...(issue?.messages ?? []), editHint]
            .filter(Boolean)
            .join('\n')
          const select = (event?: MouseEvent<HTMLButtonElement>) =>
            onSelectKey(key.index, modifierOf(event, platform))
          return (
            <div
              key={key.index}
              role="group"
              aria-label={`${layerName}, key ${key.index}: ${legendText(legend)}`}
              aria-description={issue ? issue.messages.join('. ') : undefined}
              className="absolute z-[1] flex [&>button]:!size-full"
              data-key-index={key.index}
              style={{
                left: (box.left - bounds.minX) * unit,
                top: (box.top - bounds.minY) * unit,
                width: box.width * unit,
                height: box.height * unit,
                transform: `rotate(${box.rotate}deg)`,
                transformOrigin: `${box.originX * unit}px ${box.originY * unit}px`,
              }}
              onDoubleClick={() => onActivateKey?.(key.index)}
              onContextMenu={(event: MouseEvent<HTMLDivElement>) => {
                if (!onKeyContextMenu) return
                event.preventDefault()
                onKeyContextMenu(key.index, event.clientX, event.clientY)
              }}
              onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                  if (!onKeyContextMenu) return
                  event.preventDefault()
                  const box = event.currentTarget.getBoundingClientRect()
                  onKeyContextMenu(key.index, box.left, box.bottom)
                  return
                }
                if (event.key !== 'Enter') return
                // Stop the button's native click so Enter selects and activates exactly once.
                event.preventDefault()
                select()
                onActivateKey?.(key.index)
              }}
            >
              {layerMarker ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 outline"
                  style={{ outlineColor: layerMarker, outlineOffset: 1, outlineWidth: 1.5 }}
                />
              ) : null}
              <Keycap
                legend={legend}
                w={box.width}
                selected={selectedKey === key.index || selectedKeys.has(key.index)}
                onSelect={select}
                title={title}
              />
              {issue ? (
                <span
                  aria-hidden="true"
                  data-issue={issue.severity}
                  className="pointer-events-none absolute"
                  style={{
                    background: ISSUE_COLOR[issue.severity],
                    height: 2,
                    left: '22%',
                    right: '22%',
                    bottom: 0,
                  }}
                />
              ) : null}
              {changed ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute rounded-none"
                  style={{
                    background: accentVar,
                    width: unit * 0.12,
                    height: unit * 0.12,
                    right: '8%',
                    top: '8%',
                  }}
                />
              ) : null}
            </div>
          )
        })}

        <svg
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 z-0 overflow-visible"
          width={bounds.width * unit}
          height={bounds.height * unit}
          viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`}
        >
          {drawings.flatMap((drawing) =>
            drawing.paths.map((pathData) => (
              <path
                key={`${drawing.key}-${pathData}`}
                d={pathData}
                fill="none"
                stroke="var(--arc-combo)"
                strokeWidth={ARC_STROKE}
                strokeLinecap="round"
                opacity={drawing.active ? 0.42 : 0.1}
              />
            )),
          )}
        </svg>

        {drawings.map((drawing) => {
          const placement = placements.get(drawing.key)
          if (!placement) return null
          const detail = placement.detail
          const full = labelText('full', drawing)
          const compact = detail !== 'full'
          return (
            <span
              key={drawing.key}
              title={compact ? full : undefined}
              className={`absolute z-[3] -translate-x-1/2 -translate-y-1/2 rounded-[1px] whitespace-nowrap ${
                compact ? '' : 'pointer-events-none'
              }`}
              data-label-detail={detail}
              style={{
                left: (placement.center.x - bounds.minX) * unit,
                top: (placement.center.y - bounds.minY) * unit,
                fontSize: Math.max(9, unit * 0.2),
                padding: `${unit * 0.07}px ${unit * 0.2}px`,
                fontWeight: 500,
                lineHeight: 1,
                color: 'var(--arc-combo)',
                border: '1px solid color-mix(in srgb, var(--arc-combo) 55%, transparent)',
                opacity: drawing.active ? 1 : 0.4,
              }}
            >
              {detail === 'full' ? (
                <>
                  {drawing.label}
                  {drawing.note ? (
                    <em className="ml-1 font-bold not-italic" style={{ color: 'var(--arc-combo)' }}>
                      · {drawing.note}
                    </em>
                  ) : null}
                </>
              ) : (
                labelText(detail, drawing)
              )}
            </span>
          )
        })}
      </div>
    </div>
  )
}
