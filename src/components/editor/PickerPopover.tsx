import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Props for the container that hosts the binding picker. */
export interface PickerPopoverProps {
  /** The activated key's box in viewport pixels; null when it cannot be measured. */
  anchor: { top: number; bottom: number; left: number } | null
  /** Use a bottom sheet instead of a popover next to the key. */
  sheet: boolean
  /** Called when a press lands outside the popover. */
  onClose(): void
  children: ReactNode
}

/** Width of the desktop popover, in pixels. */
const POPOVER_WIDTH = 420
/** Gap between the key and the popover, in pixels. */
const GAP = 8
/** Smallest height the popover may shrink to before it is allowed to overlap the key. */
const MIN_POPOVER_HEIGHT = 280

/**
 * Hosts the binding picker below the app header. It stays non-modal so focus and pointer input
 * remain available to the rest of the editor.
 * @param props - The key's box, the layout mode and the close handler.
 * @returns The host element.
 */
export function PickerPopover({ anchor, sheet, onClose, children }: PickerPopoverProps) {
  // Read during the first render, before the picker moves focus into its search field.
  const [opener] = useState<HTMLElement | null>(() =>
    typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null),
  )
  // Closing removes the picker, which drops focus to the body. Return it to the key that opened
  // the picker, unless focus has already moved somewhere deliberate.
  useEffect(
    () => () => {
      const active = document.activeElement
      if (opener?.isConnected && (!active || active === document.body)) opener.focus()
    },
    [opener],
  )
  const popover = useRef<HTMLDivElement>(null)
  // The popover is non-modal, so nothing else closes it when you change your mind: a press
  // anywhere outside it does. The sheet covers the page, so it has no outside to press.
  useEffect(() => {
    if (sheet) return undefined
    const closeOnPress = (event: PointerEvent) => {
      if (!popover.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', closeOnPress)
    return () => document.removeEventListener('pointerdown', closeOnPress)
  }, [sheet, onClose])
  // Re-measure when the window changes size, so the popover always fits the screen.
  const [, setResizes] = useState(0)
  useEffect(() => {
    const remeasure = () => setResizes((count) => count + 1)
    window.addEventListener('resize', remeasure)
    return () => window.removeEventListener('resize', remeasure)
  }, [])
  if (typeof document === 'undefined') return null
  if (sheet) {
    return createPortal(
      <div
        className="picker-popover-host fixed inset-x-0 bottom-0 z-50 flex flex-col"
        style={{ top: 'var(--app-header-height)' }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto border-t border-subtle bg-raised p-3">
          {children}
        </div>
      </div>,
      document.body,
    )
  }
  const viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? 800 : window.innerHeight
  const width = Math.min(POPOVER_WIDTH, viewportWidth - 2 * GAP)
  const left = anchor
    ? Math.min(Math.max(anchor.left, GAP), viewportWidth - width - GAP)
    : (viewportWidth - width) / 2
  const headerBottom =
    typeof window === 'undefined'
      ? 76
      : Number.parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue('--app-header-height'),
        ) || 76
  const floor = headerBottom + GAP
  const ceiling = viewportHeight - GAP
  const wanted = viewportHeight * 0.7
  // Room under the key and over it. The popover goes under when that fits, over when that has
  // more room, and otherwise covers the key, but it never leaves the screen.
  const below = anchor ? ceiling - (anchor.bottom + GAP) : ceiling - floor
  const above = anchor ? anchor.top - GAP - floor : 0
  let top = floor
  let maxHeight = Math.min(wanted, ceiling - floor)
  if (anchor && below >= Math.min(MIN_POPOVER_HEIGHT, wanted)) {
    top = anchor.bottom + GAP
    maxHeight = Math.min(wanted, below)
  } else if (anchor && above > below && above >= MIN_POPOVER_HEIGHT) {
    maxHeight = Math.min(wanted, above)
    top = anchor.top - GAP - maxHeight
  }
  return createPortal(
    <div className="picker-popover-host pointer-events-none fixed inset-x-0 bottom-0 z-50">
      <div
        ref={popover}
        className="pointer-events-auto fixed overflow-y-auto border border-subtle bg-raised p-3"
        style={{ left, top, width, maxHeight }}
      >
        {children}
      </div>
    </div>,
    document.body,
  )
}
